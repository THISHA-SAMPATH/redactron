// Phase 23: ten-step tasks and an explicit recovery state, on a site unlike the cloud fixtures (a school portal).
// The worker, planner and task engine are the real ones; only the browser is mocked.
import { describe, expect, it } from "vitest";
import { control, boot, drive, start } from "./fixtures/taskWorld.js";

const O = "https://portal.school.test", c = control(O);
const AREAS = ["Courses", "Timetable", "Grades", "Library", "Attendance", "Messages", "Calendar", "Assignments", "Fees", "Profile"];
const path = name => `/${name.toLowerCase()}`;
// Every page links to every area (a portal's sidebar), with fresh rids per page.
const page = (title, offset, rerender) => ({
  title: `${title} | Student portal`,
  headings: [title],
  elements: AREAS.map((name, i) => c(`r${offset + i}`, "link", name, { go: path(name), ...(rerender === name ? { mode: "rerender", newRid: `r${offset + 90 + i}` } : {}) }))
});
const site = rerender => ({
  start: `${O}/`,
  pages: Object.fromEntries([["/", page("Home", 100)], ...AREAS.map((name, n) => [path(name), page(name, 200 + n * 20, n === 3 ? rerender : undefined)])])
});

describe("ten-step tasks", { timeout: 30000 }, () => {
  it("plans all ten steps, runs each with its own approval, verifies each page and finishes truthfully", async () => {
    const world = await boot(site());
    const goal = AREAS.map(name => `open ${name.toLowerCase()}`).join(", then ");
    const { panel } = await start(world, goal);
    const { answered, final } = await drive(world, panel, { max: 14 });
    expect(final.task.total).toBe(10);
    expect(final.task.truncated).toBe(false);
    expect(final.task.state).toBe("COMPLETED");
    expect(final.task.done).toBe(10);
    expect(world.log.executed).toEqual(AREAS); // in order, each once: no duplicate action
    expect(answered).toHaveLength(10); // one approval per action, none reused
    expect(world.tab.url).toBe(`${O}/profile`);
  });

  it("a control re-created mid-task shows RECOVERING, is found again, and nothing runs twice", async () => {
    const world = await boot(site("Attendance")); // on the Library page, the Attendance link is re-rendered once
    const goal = AREAS.map(name => `open ${name.toLowerCase()}`).join(", then ");
    const { panel } = await start(world, goal);
    const { final } = await drive(world, panel, { max: 14 });
    expect(panel.posted.some(s => s.task?.state === "RECOVERING")).toBe(true);
    // Recovery is never shown together with an approval request.
    expect(panel.posted.filter(s => s.task?.state === "RECOVERING").every(s => !s.pending)).toBe(true);
    expect(final.task.state).toBe("COMPLETED");
    expect(world.log.executed).toEqual(AREAS);
  });

  it("more than ten parts: the first ten are planned and the panel says so", async () => {
    const world = await boot(site());
    const { panel } = await start(world, [...AREAS, "Home", "Courses"].map(n => `open ${n.toLowerCase()}`).join(", then "));
    panel.send({ type: "STOP" });
    const view = panel.last().task;
    expect(view.total).toBe(10);
    expect(view.truncated).toBe(true);
    expect(view.limit).toBe(10);
  });
});
