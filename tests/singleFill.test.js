// A goal that is only "type X into Y" ends once the page has confirmed the text. Found while taking the 1.1.0 store
// screenshots: only a fill inside a longer task was ever marked done, so the guide went on and asked to type the whole
// phrase ("… into Invoice email") into another field.
import { describe, expect, it } from "vitest";
import { deterministicPlan } from "../src/agentLoop.js";
import { boot, control, drive, start } from "./fixtures/taskWorld.js";

const O = "https://site.test", c = control(O), EMAIL = "demo.user@example.test";
const account = more => ({ start: `${O}/`, pages: { "/": { title: "Account settings", headings: ["Account settings"], elements: [
  c("r1", "textbox", "Contact email", { type: "email" }), c("r2", "textbox", "Phone", { type: "tel" }),
  c("r3", "textbox", "Invoice email", { type: "email", ...more }), c("r4", "textbox", "Gift note", { type: "text" })
] } } });

describe("a goal that only fills one field", { timeout: 20000 }, () => {
  for (const [goal, field, value] of [
    [`type ${EMAIL} into Invoice email`, "Invoice email", EMAIL],
    [`fill Contact email with ${EMAIL}`, "Contact email", EMAIL],
    ["enter happy birthday into Gift note", "Gift note", "happy birthday"]
  ]) it(`${goal}: one approval, one field, then finished`, async () => {
    const world = await boot(account());
    const { panel } = await start(world, goal);
    const { answered, final } = await drive(world, panel);
    expect(world.log.executed).toEqual([`fill:${field}`]);
    expect(world.log.fills).toEqual([value]);
    expect(world.log.proposals).toEqual([field]); // no second field is ever proposed
    expect(answered).toHaveLength(1);
    expect(final.task.state).toBe("COMPLETED");
    expect(final.last).toMatchObject({ kind: "done", code: "GOAL_SEQUENCE_COMPLETE" });
    expect(world.log.tabMessages).toContain("END_SESSION");
  });

  it("is not finished, and no other field is offered, when the page did not type it", async () => {
    const world = await boot(account({ mode: "refuse" }));
    const { panel } = await start(world, `type ${EMAIL} into Invoice email`);
    const { final } = await drive(world, panel);
    expect(world.log.fills).toEqual([]);
    expect([...new Set(world.log.proposals)]).toEqual(["Invoice email"]);
    expect(final.task.state).not.toBe("COMPLETED");
    expect(panel.posted.some(s => s.last?.code === "GOAL_SEQUENCE_COMPLETE")).toBe(false);
  });

  it("is not finished when it is declined", async () => {
    const world = await boot(account());
    const { panel } = await start(world, `type ${EMAIL} into Invoice email`);
    const { final } = await drive(world, panel, { decide: () => false });
    expect(world.log.executed).toEqual([]);
    expect(final.task.state).not.toBe("COMPLETED");
  });

  it("a fill inside a longer task still goes on to the next step", async () => {
    const site = account();
    site.pages["/"].elements.push(c("r5", "link", "Security", { go: "/security" }));
    site.pages["/security"] = { title: "Security", headings: ["Security"], elements: [] };
    const world = await boot(site);
    const { panel } = await start(world, `type ${EMAIL} into Invoice email, then open security`);
    const { final } = await drive(world, panel);
    expect(world.log.executed).toEqual(["fill:Invoice email", "Security"]);
    expect(final.task.state).toBe("COMPLETED");
  });
});

describe("the field that the goal names is not on the page", () => {
  const fields = [c("r1", "textbox", "Contact email", { type: "email" }), c("r2", "textbox", "Comment", { type: "text" })];
  const plan = goal => deterministicPlan(goal, { elements: fields });
  for (const goal of [`type ${EMAIL} into Invoice email`, `enter ${EMAIL} into the invoice email field`, `fill Invoice email with ${EMAIL}`, `please fill Invoice email with ${EMAIL}`])
    it(`${goal}: nothing is proposed`, () => expect(plan(goal).action).toBe("unclear"));
  it("a field that is there is still filled", () => {
    expect(plan(`type ${EMAIL} into Contact email`)).toMatchObject({ action: "fill", rid: "r1", value: "[GOAL_EMAIL_1]" });
    expect(plan("fill Comment with hello")).toMatchObject({ action: "fill", rid: "r2", value: "hello" });
  });
  it("text that names no field is still typed whole", () => {
    const one = goal => deterministicPlan(goal, { elements: [fields[1]] });
    expect(one("write a comment with thanks")).toMatchObject({ action: "fill", rid: "r2", value: "a comment with thanks" });
    expect(one("type a comment from me in Paris")).toMatchObject({ action: "fill", rid: "r2", value: "a comment from me in Paris" });
  });
});

describe("a goal that is only a search", { timeout: 20000 }, () => {
  const box = c("r1", "searchbox", "Search products", { tag: "input", type: "search" });
  const offers = c("r3", "textbox", "Email for offers", { type: "email" });
  const run = async (goal, elements, options) => {
    const world = await boot({ start: `${O}/`, pages: { "/": { title: "Shop", headings: ["Shop"], elements }, "/results": { title: "Results", headings: ["Results"], elements: [c("r9", "button", "Search")] } } });
    const { panel } = await start(world, goal);
    return { world, panel, ...(await drive(world, panel, options)) };
  };
  for (const name of ["Search", "Search button"]) it(`types the words, presses "${name}" with its own approval, then finishes`, async () => {
    const { world, answered, final } = await run("search for shoes", [box, c("r2", "button", name, { go: "/results" }), offers]);
    expect(world.log.executed).toEqual(["fill:Search products", name]);
    expect(world.log.fills).toEqual(["shoes"]);
    expect(answered).toHaveLength(2);
    expect(final.task.state).toBe("COMPLETED");
  });
  it("without a control that runs the search it ends after typing; no other field or control is offered", async () => {
    const { world, final } = await run("search for shoes", [box, offers, c("r4", "button", "Search history", { go: "/results" }), c("r6", "button", "Go", { go: "/results" }), c("r5", "link", "Find a shoes store", { go: "/results" })]);
    expect(world.log.proposals).toEqual(["Search products"]);
    expect(final.task.state).toBe("COMPLETED");
  });
  it("is not finished when pressing Search is declined", async () => {
    const { world, final } = await run("search for shoes", [box, c("r2", "button", "Search", { go: "/results" })], { decide: (_p, i) => i === 0 });
    expect(world.log.executed).toEqual(["fill:Search products"]);
    expect(final.task.state).not.toBe("COMPLETED");
  });
  it("words with \"into\" in them are searched for whole", async () => {
    const { world, final } = await run("search for flights into Oslo", [box, c("r2", "button", "Search", { go: "/results" })]);
    expect(world.log.fills).toEqual(["flights into Oslo"]);
    expect(world.log.executed).toEqual(["fill:Search products", "Search"]);
    expect(final.task.state).toBe("COMPLETED");
  });
});
