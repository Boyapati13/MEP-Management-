import assert from "node:assert/strict";

const base = process.env.TEST_BASE_URL ?? "http://127.0.0.1:3000";
let token = "";
async function request(path: string, method = "GET", data?: object, status = 200) {
  const response = await fetch(`${base}/api${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  const result = await response.json();
  assert.equal(response.status, status, JSON.stringify(result));
  return result;
}

await request("/documents/missing/takeoff", "GET", undefined, 401);
token = (await request("/login", "POST", { username: "admin", password: "ChangeMe123!" })).token;
const project = await request("/projects", "POST", { name: `Takeoff regression ${crypto.randomUUID()}` }, 201);

try {
  const drawing = await request("/documents", "POST", {
    project_id: project.id, name: "MEP plan", category: "Drawing", discipline: "HVAC", revision: "A",
    attachment_name: "plan.png", attachment_data: "data:image/png;base64,iVBORw0KGgo=",
  }, 201);
  const path = `/documents/${drawing.id}/takeoff`;
  const initial = await request(path);
  const revision = initial.revision;
  const reference = [{ x: 0.1, y: 0.1 }, { x: 0.6, y: 0.1 }];
  const measurement = { revision, page: 1, kind: "length", label: "Supply route", points: reference };
  await request(`${path}/measurements`, "POST", measurement, 400);
  const calibration = await request(`${path}/scale`, "PUT", {
    revision, page: 1, points: reference, reference_metres: 10, aspect_ratio: 2,
  });
  const length = await request(`${path}/measurements`, "POST", { ...measurement, scale_key: calibration.scale_key }, 201);
  assert.equal(length.quantity, 10);
  assert.equal(length.unit, "m");
  const shape = [{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 0.5, y: 0.5 }, { x: 0, y: 0.5 }];
  const area = await request(`${path}/measurements`, "POST", {
    ...measurement, kind: "area", label: "Floor zone", points: shape, scale_key: calibration.scale_key,
  }, 201);
  assert.equal(area.quantity, 50);
  assert.equal(area.unit, "m²");
  const edited = await request(`${path}/measurements/${area.id}`, "PUT", {
    ...measurement, kind: "area", label: "Revised floor zone",
    points: shape.map((point) => ({ x: point.x / 2, y: point.y })), scale_key: calibration.scale_key,
  });
  assert.equal(edited.quantity, 25);
  assert.equal(edited.label, "Revised floor zone");
  await request(`${path}/measurements`, "POST", {
    ...measurement, kind: "area", points: [shape[0], shape[2], shape[1], shape[3]], scale_key: calibration.scale_key,
  }, 400);
  await request(`${path}/measurements`, "POST", { ...measurement, page: 2, scale_key: calibration.scale_key }, 400);
  const count = await request(`${path}/measurements`, "POST", {
    ...measurement, page: 2, kind: "count", label: "Outlet points",
  }, 201);
  assert.equal(count.quantity, 2);
  await request(`${path}/measurements/${count.id}`, "DELETE", { revision });
  const adjustedScale = await request(`${path}/scale`, "PUT", {
    revision, page: 1, points: reference, reference_metres: 20, aspect_ratio: 2,
  });
  const adjusted = await request(path);
  assert.equal(adjusted.measurements.find((row: any) => row.id === length.id).quantity, 20);
  assert.equal(adjusted.measurements.find((row: any) => row.id === area.id).quantity, 100);
  await request(`${path}/measurements`, "POST", { ...measurement, scale_key: calibration.scale_key }, 409);
  const toBoq = `${path}/measurements/${length.id}/boq`;
  const added = await request(toBoq, "POST", { revision }, 201);
  const replayed = await request(toBoq, "POST", { revision });
  assert.equal(added.boq_item_id, replayed.boq_item_id);
  assert.equal(replayed.created, false);
  const line = await request(`/boq_items/${added.boq_item_id}`);
  assert.equal(line.source_document_id, drawing.id);
  assert.equal(line.tender_quantity, 20);
  assert.equal(line.tender_rate, 0);
  await request(`${path}/scale`, "PUT", {
    revision, page: 1, points: reference, reference_metres: 30, aspect_ratio: 2,
  }, 409);
  await request(`${path}/measurements/${length.id}`, "DELETE", { revision }, 409);
  await request(`${path}/measurements/${length.id}`, "PUT", { ...measurement, scale_key: adjustedScale.scale_key }, 409);

  await request(`/documents/${drawing.id}`, "PUT", { revision: "B" });
  const replacement = await request(path);
  assert.notEqual(replacement.revision, revision);
  assert.deepEqual(replacement.measurements, []);
  await request(`${path}/measurements`, "POST", { ...measurement, scale_key: calibration.scale_key }, 409);
  console.log("Drawing takeoff, scale validation, and BOQ export passed");
} finally {
  await request(`/projects/${project.id}`, "DELETE");
}
