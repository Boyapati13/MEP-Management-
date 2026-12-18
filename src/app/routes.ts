/**
 * MEP Management Platform — Professional ERP Navigation System
 * Reorganized into 4 Core Enterprise ERP Pillars + Administration:
 * 1. COMMERCIAL & FINANCE (BOQ, Procurement/POs, Variations & Job Costing)
 * 2. FIELD OPERATIONS & DELIVERY (Programme, Work Packages, Workforce/GPS, Site Records, WhatsApp)
 * 3. TECHNICAL & QUALITY (Drawings Studio, Submittals, RFIs, QA/QC Inspections & Handover)
 * 4. PROJECT GOVERNANCE & RISK (Control Tower, Decisions, Actions, Risk Matrix)
 * 5. ENTERPRISE SETTINGS (Projects, Companies, Roles & Audit)
 */
import {
  LayoutDashboard,
  Truck,
  HardHat,
  FileCheck2,
  Receipt,
  Sliders,
  Settings as SettingsIcon,
  Layers,
  CalendarCheck,
  Users,
  ShieldCheck,
  FileText,
  HelpCircle,
  FolderKanban,
  FileSpreadsheet,
  Package,
  ListTodo,
  CheckSquare,
  Flame,
  Building,
  UserCog,
  History,
  MapPinned,
  ClipboardList,
  TrendingUp,
  NotebookPen,
  DollarSign,
  MessageSquare,
  Briefcase,
  AlertTriangle,
  Clock,
  Wrench,
  Award,
  CheckCircle
} from 'lucide-react';

export type NavigationDomain =
  | 'dashboard'
  | 'commercial'
  | 'delivery'
  | 'technical'
  | 'controls'
  | 'settings';

export interface RouteItem {
  id: string;
  label: string;
  icon: any;
  domain: NavigationDomain;
  badgeKey?: string;
  allowedRoles?: string[];
}

export interface DomainConfig {
  id: NavigationDomain;
  label: string;
  icon: any;
  pillar: string;
  description: string;
  defaultRoute: string;
  allowedRoles?: string[];
}

export const DOMAINS: DomainConfig[] = [
  {
    id: 'dashboard',
    label: 'Home',
    pillar: 'Executive Cockpit',
    icon: LayoutDashboard,
    description: 'Executive Cockpit, Attention Radar & Key Performance Metrics',
    defaultRoute: 'dashboard'
  },
  {
    id: 'commercial',
    label: 'Commercial',
    pillar: 'Pillar 1: Financial Control',
    icon: Receipt,
    description: 'BOQ, 6-Column Job Costing, Purchase Orders & Change Variations',
    defaultRoute: 'boq',
    allowedRoles: ['Admin', 'ProjectManager', 'CommercialManager']
  },
  {
    id: 'delivery',
    label: 'Site & Planning',
    pillar: 'Pillar 2: Field Delivery',
    icon: HardHat,
    description: 'Programme Schedule, Work Packages, Mobile Workforce & Site Logs',
    defaultRoute: 'tasks'
  },
  {
    id: 'technical',
    label: 'Engineering',
    pillar: 'Pillar 3: Quality & Engineering',
    icon: FileCheck2,
    description: 'Drawing Redlines, CSI Submittals, RFIs, QA/QC Inspections & Handover',
    defaultRoute: 'documents'
  },
  {
    id: 'controls',
    label: 'Project Controls',
    pillar: 'Pillar 4: Project Governance',
    icon: Sliders,
    description: '5x5 Risk Matrix, Actions Register & Governance Decisions',
    defaultRoute: 'risks'
  },
  {
    id: 'settings',
    label: 'Settings',
    pillar: 'System Configuration',
    icon: SettingsIcon,
    description: 'Project Setup, Company Directory, Role Security & Audit Trail',
    defaultRoute: 'admin-profile',
    allowedRoles: ['Admin', 'ProjectManager']
  }
];

export const ROUTE_ITEMS: RouteItem[] = [
  // Executive & Portfolio
  { id: 'dashboard', label: 'Home', icon: LayoutDashboard, domain: 'dashboard' },
  { id: 'projects', label: 'Projects', icon: Briefcase, domain: 'dashboard' },
  { id: 'work-packages', label: 'Work Packages', icon: Layers, domain: 'dashboard' },

  // Pillar 1: Commercial & Financial Control
  { id: 'boq', label: 'BOQ & Costs', icon: FileSpreadsheet, domain: 'commercial', allowedRoles: ['Admin', 'ProjectManager', 'CommercialManager'] },
  { id: 'selections', label: 'Selections & Allowances', icon: Sliders, domain: 'commercial', allowedRoles: ['Admin', 'ProjectManager', 'CommercialManager', 'SiteEngineer'] },
  { id: 'procurement', label: 'Material Orders', icon: Package, domain: 'commercial', allowedRoles: ['Admin', 'ProjectManager', 'CommercialManager', 'SiteEngineer'] },
  { id: 'erp', label: 'Business ERP', icon: Layers, domain: 'commercial', allowedRoles: ['Admin'] },
  { id: 'warehouse', label: 'Warehouse', icon: Package, domain: 'commercial', allowedRoles: ['Admin','ProjectManager','CommercialManager'] },
  { id: 'inventory', label: 'Inventory', icon: Layers, domain: 'commercial', allowedRoles: ['Admin', 'ProjectManager', 'CommercialManager', 'SiteEngineer'] },
  { id: 'procurement-risk', label: 'Delivery Risks', icon: Truck, domain: 'commercial', allowedRoles: ['Admin', 'ProjectManager', 'CommercialManager', 'SiteEngineer'] },
  { id: 'change_orders', label: 'Variations & Claims', icon: Receipt, domain: 'commercial', allowedRoles: ['Admin', 'ProjectManager', 'CommercialManager'] },
  { id: 'payroll', label: 'Payroll & Timesheets', icon: DollarSign, domain: 'commercial', allowedRoles: ['Admin', 'CommercialManager'] },

  // Pillar 2: Field & Site Operations
  { id: 'tasks', label: 'Schedule', icon: CalendarCheck, domain: 'delivery' },
  { id: 'messages', label: 'Messages', icon: MessageSquare, domain: 'delivery', badgeKey: 'unread_messages' },
  { id: 'workforce', label: 'Attendance', icon: Users, domain: 'delivery' },
  { id: 'workers', label: 'Employees', icon: HardHat, domain: 'delivery' },
  { id: 'worker-assignments', label: 'Assignments', icon: Users, domain: 'delivery' },
  { id: 'site-instructions', label: 'Site Instructions', icon: ClipboardList, domain: 'delivery' },
  { id: 'punch-clock', label: 'Clock In / Out', icon: Clock, domain: 'delivery' },
  { id: 'attendance-exceptions', label: 'Attendance Exceptions', icon: AlertTriangle, domain: 'delivery' },
  { id: 'shift-templates', label: 'Shifts', icon: Clock, domain: 'delivery' },
  { id: 'leave', label: 'Leave', icon: CalendarCheck, domain: 'delivery' },
  { id: 'leave-approvals', label: 'Leave Approvals', icon: CheckCircle, domain: 'delivery' },
  { id: 'updates', label: 'Daily Logs', icon: ClipboardList, domain: 'delivery' },
  { id: 'progress', label: 'Progress', icon: TrendingUp, domain: 'delivery' },
  { id: 'sites', label: 'Sites', icon: MapPinned, domain: 'delivery' },
  { id: 'equipment', label: 'Equipment', icon: Wrench, domain: 'delivery' },
  { id: 'octo-inbox', label: 'Inbox', icon: ClipboardList, domain: 'delivery', allowedRoles: ['Admin', 'ProjectManager'] },

  // Pillar 3: Technical & Quality Engineering
  { id: 'documents', label: 'Drawings & Documents', icon: FolderKanban, domain: 'technical' },
  { id: 'submittals', label: 'Submittals', icon: FileCheck2, domain: 'technical' },
  { id: 'rfis', label: 'RFIs', icon: HelpCircle, domain: 'technical' },
  { id: 'inspections', label: 'Inspections', icon: ShieldCheck, domain: 'technical' },
  { id: 'ncrs', label: 'Non-Conformances', icon: AlertTriangle, domain: 'technical' },
  { id: 'field-notes', label: 'Field Notes', icon: NotebookPen, domain: 'technical' },
  { id: 'punchlist', label: 'Snags', icon: CheckSquare, domain: 'technical' },
  { id: 'commissioning', label: 'Commissioning', icon: Award, domain: 'technical' },
  { id: 'handover', label: 'Handover', icon: FileText, domain: 'technical' },

  // Pillar 4: Project Governance & Controls
  { id: 'risks', label: 'Risks', icon: Flame, domain: 'controls' },
  { id: 'actions', label: 'Actions', icon: ListTodo, domain: 'controls' },
  { id: 'decisions', label: 'Decisions', icon: CheckSquare, domain: 'controls' },

  // System Administration
  { id: 'admin-profile', label: 'Profile', icon: UserCog, domain: 'settings', allowedRoles: ['Admin', 'ProjectManager'] },
  { id: 'setup-checklist', label: 'Setup', icon: CheckSquare, domain: 'settings', allowedRoles: ['Admin', 'ProjectManager'] },
  { id: 'companies', label: 'Companies', icon: Building, domain: 'settings', allowedRoles: ['Admin', 'ProjectManager'] },
  { id: 'users', label: 'Users', icon: UserCog, domain: 'settings', allowedRoles: ['Admin'] },
  { id: 'audit', label: 'Activity History', icon: History, domain: 'settings', allowedRoles: ['Admin'] }
];
