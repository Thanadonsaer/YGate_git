import test from "node:test";
import assert from "node:assert/strict";
import { breadcrumbFor, navHrefFor, navigation, routeRequirement, titles } from "./navigation.ts";

test("uses TOR-aligned monitoring menu names", () => {
  const labels = navigation.flatMap((group) => group.items.map((item) => item.label));
  assert.deepEqual(labels.slice(0, 12), [
    "Portfolio Monitoring",
    "Site Dashboard",
    "Analytics",
    "Forecast",
    "SCADA",
    "Alarms & Event Logbook",
    "Reports",
    "GIS Asset Map",
    "Plant & Asset Manager",
    "Middleware Gateways",
    "Device Models",
    "SCADA Builder",
  ]);
  assert.equal(titles["/"], "Portfolio Monitoring");
  assert.equal(titles["/scada/live"], "SCADA");
});

test("site dashboards sit under the Site Dashboard menu and need plant:read", () => {
  assert.deepEqual(breadcrumbFor("/sites/abc/devices").map((crumb) => crumb.label), ["Monitoring", "Site Dashboard"]);
  assert.equal(navHrefFor("/sites/abc"), "/sites");
  assert.equal(routeRequirement("/sites/abc"), "plant:read");
  assert.equal(routeRequirement("/users"), "user:read");
});
