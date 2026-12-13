import assert from "node:assert/strict";

const base = process.env.TEST_BASE_URL ?? "http://127.0.0.1:3000";
const login = await fetch(`${base}/api/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ username: "admin", password: "ChangeMe123!" }),
});
assert.equal(login.status, 200);
const { token } = await login.json();
assert.equal((await fetch(`${base}/api/auth/register-organization`, { method: "POST" })).status, 401);
assert.equal((await fetch(`${base}/api-config.js`)).status, 200);
assert.equal((await fetch(`${base}/server.cjs`)).status, 404);
assert.equal((await fetch(`${base}/server.cjs.map`)).status, 404);

async function request(path: string, method = "GET", data?: object, expectedStatus = 200) {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  const body = data instanceof FormData ? data : data && JSON.stringify(data);
  if (typeof body === "string") headers["Content-Type"] = "application/json";
  const response = await fetch(`${base}/api${path}`, { method, headers, body });
  const result = await response.json();
  assert.equal(response.status, expectedStatus, JSON.stringify(result));
  return result;
}

const project = await request("/projects", "POST", {
  name: `BOQ task regression ${crypto.randomUUID()}`,
  start_date: "2027-01-01",
  end_date: "2027-01-10",
}, 201);
const otherProject = await request("/projects", "POST", { name: `Undated BOQ ${crypto.randomUUID()}` }, 201);

try {
  const manualTask = await request("/tasks", "POST", {
    project_id: project.id, title: "Existing manual task", status: "In Progress", progress: 35, assignee: "Current installer",
    start: "2027-01-03", end: "2027-01-05", baseline_end_date: "2027-01-05", wbs_code: "INSTALL-01",
  }, 201);
  const existingItem = await request("/boq_items", "POST", {
    project_id: project.id, item_number: "H-01", description: "Heat pump installation",
    specification: "Follow the approved submittal", discipline: "HVAC", unit: "No", tender_quantity: 0,
  }, 201);
  const path = `/projects/${project.id}/convert-boq-to-tasks`;
  const first = await request(path, "POST", {});
  assert.equal(first.converted_count, 1);
  assert.equal(first.unscheduled_count, 0);

  const tasks = await request(`/tasks?project_id=${project.id}`);
  const existingManual = tasks.find((task: any) => task.id === manualTask.id);
  assert.equal(existingManual.progress, 35);
  assert.equal(existingManual.assignee, "Current installer");
  const generated = tasks.find((task: any) => task.boq_item_id === existingItem.id);
  assert.equal(generated.title, "[H-01] Heat pump installation");
  assert.equal(generated.trade, "HVAC");
  assert.match(generated.description, /approved submittal/);
  assert.equal(generated.progress, 0);
  assert.ok(!generated.assignee && !generated.drawing_ref && !generated.work_package_id);
  assert.ok(generated.start >= "2027-01-01" && generated.end <= "2027-01-10");
  assert.ok(!generated.baseline_start_date);

  const second = await request(path, "POST", {});
  assert.equal(second.converted_count, 0);
  assert.equal(second.already_linked_count, 1);
  const details = await request(`/boq/${existingItem.id}/details`);
  assert.deepEqual(details.tasks.map((task: any) => task.id), [generated.id]);

  const csv = [
    "Item Number,Description,Quantity,Unit,Rate,Amount,Discipline",
    'E-01,"Supply panel, 4 modules",0,No,10,0,Electrical',
    'E-02,"Cable with ""fire rated"" jacket","1,250",m,2,2500,Electrical',
    'E-03,"Cable with ""fire rated"" jacket",3,m,2,6,Electrical',
    ",Total,,,,2506,",
  ].join("\r\n");
  function upload(projectId?: string) {
    const form = new FormData();
    form.append("file", new Blob([csv], { type: "text/csv" }), "test-boq.csv");
    if (projectId) form.append("project_id", projectId);
    return form;
  }

  await request("/boq/import", "POST", upload(), 400);
  const imported = await request("/boq/import", "POST", upload(otherProject.id));
  assert.equal(imported.imported, 3);
  assert.equal(imported.tender_amount, 2506);
  assert.equal(imported.tasks_created, 3);
  assert.equal(imported.tasks_unscheduled, 3);
  assert.equal(imported.material_requests_created, 2);

  const importedItems = await request(`/boq_items?project_id=${otherProject.id}`);
  assert.equal(importedItems.find((item: any) => item.item_number === "E-01").tender_quantity, 0);
  const cable = importedItems.find((item: any) => item.item_number === "E-02");
  assert.equal(cable.tender_quantity, 1250);
  assert.equal(cable.description, 'Cable with "fire rated" jacket');

  const importedTasks = await request(`/tasks?project_id=${otherProject.id}`);
  assert.equal(importedTasks.length, 3);
  assert.ok(importedTasks.every((task: any) => !task.start && !task.end && task.boq_item_id));
  const replay = await request("/boq/import", "POST", upload(otherProject.id));
  assert.equal(replay.already_imported, true);
  assert.equal(replay.document_id, imported.document_id);
  assert.equal(replay.tasks_created, 0);
  assert.equal((await request(`/boq_items?project_id=${otherProject.id}`)).length, 3);
  assert.equal((await request(`/tasks?project_id=${project.id}`)).length, 2);

  const repeatPath = `/tasks/${generated.id}/repeat`;
  const repeat = { first_date: "2027-01-31", through_date: "2027-03-31", frequency: "monthly" };
  await request(repeatPath, "POST", { ...repeat, first_date: "2027-02-31" }, 400);
  assert.equal((await request(repeatPath, "POST", repeat)).created_count, 3);
  const repeatingTasks = (await request(`/tasks?project_id=${project.id}`))
    .filter((task: any) => task.id.startsWith("repeat-"));
  assert.deepEqual(repeatingTasks.map((task: any) => task.start).sort(), ["2027-01-31", "2027-02-28", "2027-03-31"]);
  assert.ok(repeatingTasks.every((task: any) => task.progress === 0 && !task.boq_item_id));
  assert.equal((await request(repeatPath, "POST", repeat)).skipped_count, 3);
  assert.equal((await request(`/boq/${existingItem.id}/details`)).tasks.length, 1);
  assert.equal((await request(`/tasks?project_id=${otherProject.id}`)).length, 3);

  await request(`/boq_items/${cable.id}`, "PUT", { revised_quantity: 1200 });
  const requests = await request(`/material_requests?project_id=${otherProject.id}`);
  assert.deepEqual(requests.map((row: any) => [row.boq_reference, row.quantity]).sort(), [
    ["E-02", 1200], ["E-03", 3],
  ]);
  assert.ok(requests.every((row: any) => !row.supplier && !row.required_date));

  await request(`/projects/${otherProject.id}/recalculate-schedule`, "POST", {}, 400);
  const schedulePath = `/projects/${project.id}/recalculate-schedule`;
  const result = await request(schedulePath, "POST", {});
  assert.ok(result.updated_count > 0);
  const protectedTask = await request(`/tasks/${manualTask.id}`);
  assert.equal(protectedTask.end, "2027-01-05");
  assert.equal(protectedTask.baseline_end_date, "2027-01-05");
  assert.equal(protectedTask.wbs_code, "INSTALL-01");
  assert.ok(result.tasks.every((task: any) => task.end <= "2027-01-10"));
  assert.equal((await request(schedulePath, "POST", {})).updated_count, 0);
  console.log("BOQ import and task generation passed");
} finally {
  await request(`/projects/${otherProject.id}`, "DELETE");
  await request(`/projects/${project.id}`, "DELETE");
}
