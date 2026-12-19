import { validRole, validPassword, loginTaken, accountWrite } from "../accountPolicy";
import { Express, Request, Response } from "express";
import crypto from "crypto";
import multer from "multer";
import { GoogleGenAI } from "@google/genai";
import { MEP_REFERENCE_KNOWLEDGE, MEP_DEFECT_PATTERNS, suggestFixFallback } from "../../mep_brain";
import { db, rowToDict } from "../db/connection";
import {
  SESSION_LIFETIME_MS,
  ROLE_DEFINITIONS,
  ROLE_PERMS,
  TABLE_CONFIG,
  VALID_TRANSITIONS,
  NOTIFY_WORTHY_STATUSES,
} from "../config/constants";
import {
  hashPassword,
  verifyPassword,
  checkLoginRateLimit,
  recordLoginFailure,
  clearLoginFailures,
} from "../middleware/rateLimit";
import {
  AuthenticatedUser,
  authRequired,
  getCurrentUser,
  canAccessProject,
  hasProjectAccess,
  canAccessCompany,
  canAccessWorkPackage,
  projectScopeSql,
  canView,
  canEdit,
  canDelete,
  canPerformAction,
  externalRecordDto,
  canAccessRecord,
} from "../middleware/auth";
import { auditSafeValue, writeAudit, createNotification } from "../services/auditService";
import {
  normaliseHeader,
  extractDocumentText,
  parseImportNumber,
  normaliseProjectDateCandidate,
  fallbackProjectSetupSuggestions,
} from "../services/documentParserService";
import {
  haversineDistance,
  geofenceStatus,
  getWorkerPrincipal,
  getActiveWorkerAssignment,
  canAccessWorker,
  canAccessSite,
  canAccessAttendance,
  canAccessSiteInstruction,
  canAccessPayroll,
  safeTimeZone,
  zonedParts,
  addIsoDays,
  weekdayNumber,
  parseWorkingDays,
  getWorkerShift,
  resolveWorkDateForPunch,
  isPublicHoliday,
  scheduledWorkingDay,
  attendanceStatusForRecord,
  recalculateAttendanceRecord,
  calculateDailyAttendanceStatus,
  chargeableLeaveDays,
} from "../services/workforceService";
import { registerWorkPackageRoutes } from "../routes/workPackageRoutes";
import { registerProcurementRoutes } from "../routes/procurementRoutes";
import { registerRiskRoutes } from "../routes/riskRoutes";
import { registerOctoRoutes } from "../routes/octoRoutes";
import { registerTaskRoutes } from "../routes/taskRoutes";
import { registerProgressRoutes } from "../routes/progressRoutes";
import { getNextSequence } from "../services/referenceSequence";
import { syncProcurementTaskBlocker } from "../services/blockerService";
import { calculateRiskScore } from "../services/riskService";
import {
  extractContractorDocumentIntelligence,
  applyContractorIntelligenceAndVerify,
  normalizeDate,
} from "../services/contractorDocIntelligence";

export function registerUserController(app: Express): void {
  // Roles Definition & Matrix Endpoint
  app.get("/api/roles", authRequired, (_req, res) => {
    res.json({
      roles: ROLE_DEFINITIONS,
      permissions: ROLE_PERMS,
    });
  });

  // High-Level User Administration
  app.get("/api/users", authRequired, (req, res) => {
    if (req.user!.role !== "Admin") {
      res.status(403).json({ error: "Admin access required" });
      return;
    }
    const rows = db.prepare(`
      SELECT u.id, u.username, u.name, u.role, u.email, u.phone, u.company_id, u.company, u.trade, u.work_package_id,
        u.stakeholder_type, u.created_by_admin, u.must_change_password,
        COALESCE(u.status, 'Active') as status, u.created_at, u.last_login,
        (SELECT COUNT(*) FROM project_memberships pm WHERE pm.user_id = u.id AND pm.active = 1) as project_count,
        (SELECT GROUP_CONCAT(p.name, ', ') FROM project_memberships pm JOIN projects p ON p.id = pm.project_id WHERE pm.user_id = u.id AND pm.active = 1) as project_names
      FROM users u
      ORDER BY CASE WHEN u.role = 'Admin' THEN 1 WHEN u.role = 'ProjectManager' THEN 2 ELSE 3 END, u.name
    `).all();
    res.json(rows.map(rowToDict));
  });

  app.post("/api/users", authRequired, (req, res) => {
    if (req.user!.role !== "Admin") {
      res.status(403).json({ error: "Admin access required" });
      return;
    }
    const { username, name, password, role, email, phone, company_id, company, trade, work_package_id, status, project_ids, project_id, access_scope, allowed_work_package_ids } = req.body || {};
    if (typeof username !== "string" || !username.trim() || !validPassword(password) || !validRole(role)) {
      res.status(400).json({ error: "Enter a username, valid role and at least 12 password characters." });
      return;
    }
    if (loginTaken(username, String(email || ""))) {
      res.status(409).json({ error: "Email or username already in use." });
      return;
    }
    const id = crypto.randomUUID();
    const assignedRole = role;
    const userStatus = status || "Active";
    const now = new Date().toISOString();
    const scope = access_scope || (assignedRole === 'Subcontractor' ? 'work_package' : null);
    const allowedWpIds = allowed_work_package_ids ? (Array.isArray(allowed_work_package_ids) ? JSON.stringify(allowed_work_package_ids) : String(allowed_work_package_ids)) : null;

    try {
      accountWrite(() => {
        db.prepare(`
          INSERT INTO users (id, username, name, password_hash, role, email, phone, company_id, company, trade, work_package_id, status, access_scope, allowed_work_package_ids, created_at, must_change_password)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        `).run(
          id, username.trim(), (name || username).trim(), hashPassword(password), assignedRole,
          email ? String(email).trim() : null,
          phone ? String(phone).trim() : null,
          company_id ? String(company_id).trim() : null,
          company ? String(company).trim() : null,
          trade ? String(trade).trim() : "General MEP",
          work_package_id ? String(work_package_id).trim() : null,
          userStatus,
          scope,
          allowedWpIds,
          now
        );

        // Project assignments
        const allProjectIds = new Set<string>();
        if (Array.isArray(project_ids)) {
          project_ids.forEach(p => p && allProjectIds.add(p));
        }
        if (project_id) {
          allProjectIds.add(project_id);
        }

        if (assignedRole === "Admin" || (Array.isArray(project_ids) && project_ids.includes("ALL"))) {
          const projects = db.prepare("SELECT id FROM projects").all() as { id: string }[];
          const insertMem = db.prepare("INSERT OR IGNORE INTO project_memberships VALUES (?, ?, ?, 1)");
          for (const p of projects) {
            insertMem.run(id, p.id, assignedRole === "Admin" ? "Executive" : assignedRole);
          }
        } else if (allProjectIds.size > 0) {
          const insertMem = db.prepare("INSERT OR IGNORE INTO project_memberships VALUES (?, ?, ?, 1)");
          for (const pid of allProjectIds) {
            insertMem.run(id, pid, assignedRole);
          }
        }

        writeAudit(req.user!.user_id, "users", id, "SYSTEM", "CREATE_USER", null, {
          username, name, role: assignedRole, email, company_id, company, trade, work_package_id, status: userStatus, project_ids
      });

      });
      res.status(201).json({ id, username, name, role: assignedRole, status: userStatus });
    } catch (err: any) {
      res.status(400).json({ error: err.message || "Failed to create user" });
    }
  });

  app.put("/api/users/:id", authRequired, (req, res) => {
    if (req.user!.role !== "Admin") {
      res.status(403).json({ error: "Admin access required" });
      return;
    }
    const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.params.id) as any;
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    const data = req.body || {};
    const name = data.name !== undefined ? String(data.name).trim() : user.name;
    const role = data.role !== undefined ? String(data.role).trim() : user.role;
    const email = data.email !== undefined ? String(data.email).trim() : user.email;
    const phone = data.phone !== undefined ? String(data.phone).trim() : user.phone;
    const company_id = data.company_id !== undefined ? String(data.company_id).trim() : user.company_id;
    const company = data.company !== undefined ? String(data.company).trim() : user.company;
    const trade = data.trade !== undefined ? String(data.trade).trim() : user.trade;
    const work_package_id = data.work_package_id !== undefined ? String(data.work_package_id).trim() : user.work_package_id;
    const status = data.status !== undefined ? String(data.status).trim() : (user.status || "Active");

    if (!validRole(role) || (user.id === req.user.user_id && (role !== "Admin" || status !== "Active"))) {
      res.status(400).json({ error: "Invalid role or change to own administrator access." });
      return;
    }
    if (loginTaken(user.username, email || "", user.id)) {
      res.status(409).json({ error: "Email already in use." });
      return;
    }
    const reset = data.password !== undefined && data.password !== "";
    if (reset && !validPassword(data.password)) {
      res.status(400).json({ error: "Enter at least 12 password characters." });
      return;
    }
    const pwHash = reset ? hashPassword(data.password) : user.password_hash;
    accountWrite(() => {
      if (reset || role !== user.role || status !== user.status || company_id !== user.company_id) {
        db.prepare("DELETE FROM sessions WHERE user_id=?").run(user.id);
      }
      if (reset) db.prepare("UPDATE users SET must_change_password=1 WHERE id=?").run(user.id);
      if (role !== user.role) db.prepare("UPDATE project_memberships SET access_role=? WHERE user_id=?").run(role === "Admin" ? "Executive" : role, user.id);
      db.prepare(`
        UPDATE users SET name=?, role=?, email=?, phone=?, company_id=?, company=?, trade=?, work_package_id=?, status=?, password_hash=?
        WHERE id=?
      `).run(name, role, email, phone, company_id, company, trade, work_package_id, status, pwHash, req.params.id);

      // Update project memberships if provided
      if (Array.isArray(data.project_ids)) {
        db.prepare("UPDATE project_memberships SET active=0 WHERE user_id=?").run(req.params.id);
        if (role === "Admin" || data.project_ids.includes("ALL")) {
          const projects = db.prepare("SELECT id FROM projects").all() as { id: string }[];
          const ins = db.prepare(`
            INSERT INTO project_memberships (user_id, project_id, access_role, active)
            VALUES (?, ?, ?, 1)
            ON CONFLICT(user_id, project_id) DO UPDATE SET active=1, access_role=excluded.access_role
          `);
          for (const p of projects) {
            ins.run(req.params.id, p.id, role === "Admin" ? "Executive" : role);
          }
        } else {
          const ins = db.prepare(`
            INSERT INTO project_memberships (user_id, project_id, access_role, active)
            VALUES (?, ?, ?, 1)
            ON CONFLICT(user_id, project_id) DO UPDATE SET active=1, access_role=excluded.access_role
          `);
          for (const pid of data.project_ids) {
            if (pid) ins.run(req.params.id, pid, role);
          }
        }
      }

      writeAudit(req.user!.user_id, "users", req.params.id, "SYSTEM", "UPDATE_USER", {
        name: user.name, role: user.role, status: user.status
      }, { name, role, email, phone, company_id, company, trade, work_package_id, status });

    });
    res.json({ id: req.params.id, username: user.username, name, role, email, phone, company_id, company, trade, work_package_id, status });
  });

  app.post("/api/users/:id/toggle-status", authRequired, (req, res) => {
    if (req.user!.role !== "Admin") {
      res.status(403).json({ error: "Admin access required" });
      return;
    }
    if (req.params.id === req.user!.user_id) {
      res.status(400).json({ error: "Cannot deactivate your own administrator account" });
      return;
    }
    const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.params.id) as any;
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    const newStatus = (user.status === "Inactive") ? "Active" : "Inactive";
    db.prepare("DELETE FROM sessions WHERE user_id=?").run(req.params.id);
    db.prepare("UPDATE users SET status=? WHERE id=?").run(newStatus, req.params.id);
    writeAudit(req.user!.user_id, "users", req.params.id, "SYSTEM", "TOGGLE_USER_STATUS", { status: user.status }, { status: newStatus });
    res.json({ ok: true, status: newStatus });
  });

  app.post("/api/users/:id/reset-password", authRequired, (req, res) => {
    if (req.user!.role !== "Admin") {
      res.status(403).json({ error: "Admin access required" });
      return;
    }
    const { new_password } = req.body || {};
    if (!validPassword(new_password)) {
      res.status(400).json({ error: "Enter at least 12 password characters." });
      return;
    }
    const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.params.id) as any;
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    db.prepare("DELETE FROM sessions WHERE user_id=?").run(req.params.id);
    db.prepare("UPDATE users SET password_hash=?, must_change_password=1 WHERE id=?").run(hashPassword(new_password), req.params.id);
    writeAudit(req.user!.user_id, "users", req.params.id, "SYSTEM", "RESET_USER_PASSWORD", null, { username: user.username });
    res.json({ ok: true });
  });

  app.delete("/api/users/:id", authRequired, (req, res) => {
    if (req.user!.role !== "Admin") {
      res.status(403).json({ error: "Admin access required" });
      return;
    }
    if (req.params.id === req.user!.user_id) {
      res.status(400).json({ error: "Cannot delete your own administrator account" });
      return;
    }
    const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.params.id) as any;
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    db.prepare("DELETE FROM project_memberships WHERE user_id=?").run(req.params.id);
    db.prepare("DELETE FROM sessions WHERE user_id=?").run(req.params.id);
    db.prepare("DELETE FROM notifications WHERE user_id=?").run(req.params.id);
    db.prepare("DELETE FROM users WHERE id=?").run(req.params.id);
    writeAudit(req.user!.user_id, "users", req.params.id, "SYSTEM", "DELETE_USER", { username: user.username, name: user.name, role: user.role }, null);
    res.json({ ok: true });
  });

  app.get("/api/users/:id/projects", authRequired, (req, res) => {
    if (req.user!.role !== "Admin") {
      res.status(403).json({ error: "Admin access required" });
      return;
    }
    const rows = db.prepare(`
      SELECT p.id, p.name, pm.access_role, COALESCE(pm.active, 0) as active
      FROM projects p
      LEFT JOIN project_memberships pm ON pm.project_id = p.id AND pm.user_id = ?
    `).all(req.params.id);
    res.json(rows.map(rowToDict));
  });

  app.put("/api/users/:id/projects", authRequired, (req, res) => {
    if (req.user!.role !== "Admin") {
      res.status(403).json({ error: "Admin access required" });
      return;
    }
    const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.params.id) as any;
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    if (Array.isArray(req.body?.project_ids)) {
      const projectIds: string[] = req.body.project_ids;
      db.prepare("UPDATE project_memberships SET active=0 WHERE user_id=?").run(req.params.id);
      const roleName = user.role === "Admin" ? "Project Manager" : user.role === "Subcontractor" ? "Subcontractor" : "Site Engineer";
      for (const pid of projectIds) {
        db.prepare(`
          INSERT INTO project_memberships (user_id, project_id, access_role, active)
          VALUES (?, ?, ?, 1)
          ON CONFLICT(user_id, project_id) DO UPDATE SET active=1, access_role=excluded.access_role
        `).run(req.params.id, pid, roleName);
      }
      writeAudit(req.user!.user_id, "users", req.params.id, "SYSTEM", "update_project_memberships", null, { project_ids: projectIds });
      res.json({ ok: true });
      return;
    }

    const memberships = req.body?.memberships || [];
    for (const m of memberships) {
      db.prepare(`
        INSERT INTO project_memberships (user_id, project_id, access_role, active)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(user_id, project_id) DO UPDATE SET access_role=excluded.access_role, active=excluded.active
      `).run(req.params.id, m.project_id, m.access_role || "Member", m.active ? 1 : 0);
    }
    writeAudit(req.user!.user_id, "users", req.params.id, "SYSTEM", "update_project_memberships", null, { memberships });
    res.json({ ok: true });
  });

  // Enterprise Immutable Audit Trail Endpoint
  const handleGetAuditLogs = (req: Request, res: Response) => {
    if (!canView(req.user!, "audit") && req.user!.role !== "Admin" && req.user!.role !== "ProjectManager") {
      res.status(403).json({ error: "Access denied to audit trail" });
      return;
    }
    const projectId = (req.query.project_id as string) || "";
    const moduleFilter = (req.query.module as string) || "";
    const recordIdFilter = (req.query.record_id as string) || "";
    const params: any[] = [];
    let where = "1=1";
    if (projectId && projectId !== "ALL") {
      where += " AND (a.project_id = ? OR a.project_id = 'SYSTEM')";
      params.push(projectId);
    }
    if (moduleFilter) {
      where += " AND a.module = ?";
      params.push(moduleFilter);
    }
    if (recordIdFilter) {
      where += " AND a.record_id = ?";
      params.push(recordIdFilter);
    }
    const rows = db.prepare(`
      SELECT a.*, COALESCE(u.name, u.username, a.user_id) as user_name, u.role as user_role, p.name as project_name
      FROM audit_logs a
      LEFT JOIN users u ON u.id = a.user_id
      LEFT JOIN projects p ON p.id = a.project_id
      WHERE ${where}
      ORDER BY a.created_at DESC
      LIMIT 250
    `).all(...params);
    res.json(rows.map(rowToDict));
  };

  app.get("/api/audit_logs", authRequired, handleGetAuditLogs);
  app.get("/api/audit", authRequired, handleGetAuditLogs);

  // Per-record activity feed (audit_logs + status history + comments + linked messages)
  app.get("/api/chatter/:module/:recordId", authRequired, (req: Request, res: Response) => {
    try {
      const { module, recordId } = req.params;
      const user = req.user!;
      if (['Client', 'Worker', 'Subcontractor'].includes(user.role)) {
        res.json([]);
        return;
      }
      const requestedProject = req.query.project_id as string | undefined;
      const scope = projectScopeSql(user, requestedProject, 'a.project_id');
      if (!scope.where || (module === 'all' ? user.role !== 'Admin' : !canView(user, module))) {
        res.status(403).json({ error: 'No access to activity' });
        return;
      }
      let projectId = requestedProject;
      if (module === 'tasks' || module === 'work_packages' || module === 'site_instructions' || module === 'clarifications') {
        const record = db.prepare(`SELECT * FROM ${module} WHERE id=?`).get(recordId) as any;
        if (!record || !canAccessRecord(user, record, 'view', module) ||
            (requestedProject && requestedProject !== record.project_id)) {
          res.status(404).json({ error: 'Record unavailable' });
          return;
        }
        projectId = record.project_id;
      }
      const items: any[] = [];

      const audits = db.prepare(`
        SELECT a.id, a.user_id, COALESCE(u.name, u.username, a.user_id) as actor_name,
               u.role as actor_role, a.action, a.old_value, a.new_value, a.created_at
        FROM audit_logs a
        LEFT JOIN users u ON u.id = a.user_id
        WHERE a.record_id = ? AND (? = 'all' OR a.module = ?) AND (${scope.where})
        ORDER BY a.created_at DESC
        LIMIT 100
      `).all(recordId, module, module, ...scope.params) as any[];

      for (const a of audits) {
        items.push({
          id: `audit-${a.id}`,
          kind: "audit",
          actor_name: a.actor_name,
          actor_role: a.actor_role || "System",
          action: a.action,
          summary: `${a.action.replace(/_/g, " ")}`,
          old_value: a.old_value,
          new_value: a.new_value,
          created_at: a.created_at,
        });
      }

      if (module === "tasks") {
        const hist = db.prepare(`
          SELECT id, changed_by as actor_name, old_status as from_status, new_status as to_status, comment as notes, changed_at as created_at
          FROM task_status_history WHERE task_id = ? ORDER BY changed_at DESC LIMIT 50
        `).all(recordId) as any[];
        for (const h of hist) {
          items.push({
            id: `hist-${h.id}`,
            kind: "status_change",
            actor_name: h.actor_name || "System",
            actor_role: "Workflow",
            action: "status_change",
            summary: `Stage changed: ${h.from_status || "New"} -> ${h.to_status}${h.notes ? ` (${h.notes})` : ""}`,
            created_at: h.created_at,
          });
        }
      }

      if (module === "clarifications") {
        const comments = db.prepare(`
          SELECT id, user_name as actor_name, company_name as actor_role, comment_text, created_at
          FROM clarification_comments WHERE clarification_id = ? ORDER BY created_at DESC LIMIT 50
        `).all(recordId) as any[];
        for (const c of comments) {
          items.push({
            id: `cmt-${c.id}`,
            kind: "comment",
            actor_name: c.actor_name,
            actor_role: c.actor_role || "Member",
            action: "comment",
            summary: c.comment_text,
            created_at: c.created_at,
          });
        }
      }

      if (module === "site_instructions") {
        const updates = db.prepare(`
          SELECT id, user_name as actor_name, update_type, content, created_at
          FROM site_instruction_updates WHERE instruction_id = ? ORDER BY created_at DESC LIMIT 50
        `).all(recordId) as any[];
        for (const u of updates) {
          items.push({
            id: `siu-${u.id}`,
            kind: "comment",
            actor_name: u.actor_name,
            actor_role: u.update_type || "Update",
            action: "comment",
            summary: u.content,
            created_at: u.created_at,
          });
        }
      }

      try {
        const msgs = db.prepare(`
          SELECT id, sender_name as actor_name, sender_role as actor_role, subject, body, created_at
          FROM project_messages WHERE linked_item_id = ? AND project_id = ? AND linked_item_type = ?
          ORDER BY created_at DESC LIMIT 50
        `).all(recordId, projectId || null, module) as any[];
        for (const m of msgs) {
          items.push({
            id: `msg-${m.id}`,
            kind: "message",
            actor_name: m.actor_name,
            actor_role: m.actor_role,
            action: "message",
            summary: m.subject ? `${m.subject}: ${m.body}` : m.body,
            created_at: m.created_at,
          });
        }
      } catch {}

      items.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
      res.json(items.slice(0, 100));
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to load chatter" });
    }
  });
}
