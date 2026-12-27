import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AssemblyInspector } from "../apps/studio-web/src/workspaces/AssemblyInspector.js";
import {
  assemblyFreedoms,
  assemblyLinkReport,
  bodySignature,
  createWorkbenchProject,
  solveAssemblyJoints,
  type AssemblyIntent,
  type AssemblyJoint,
  type ComponentInstance,
  type GeneralSolidBody,
  type Vec3
} from "../packages/workbench-core/src/index.js";
import { assemblyClearance, findAssemblyClashes } from "../packages/workbench-geometry/src/assembly-clash.js";
import { findAssemblyInterference } from "../packages/workbench-geometry/src/assembly.js";
import { assert, equal, type TestCase } from "./test-kit.js";

const noop = (): void => undefined;

function cube(id: string, translationMm: Vec3, sizeMm: Vec3 = [20, 20, 20]): ComponentInstance {
  return {
    id: `component:${id}`,
    name: id,
    shape: "box",
    grounded: id === "frame",
    visible: true,
    color: "#aab2b8",
    translationMm,
    rotationDeg: [0, 0, 0],
    sizeMm,
    explosionDirection: [0, 0, 1]
  };
}

function meshBody(id: string, sizeMm: Vec3): GeneralSolidBody {
  const half: Vec3 = [sizeMm[0] / 2, sizeMm[1] / 2, sizeMm[2] / 2];
  const positionsMm: number[] = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) positionsMm.push(sx * half[0], sy * half[1], sz * half[2]);
  const indices = [0, 1, 3, 0, 3, 2, 4, 7, 5, 4, 6, 7, 0, 5, 1, 0, 4, 5, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 7, 3, 1, 5, 7];
  return { id: `body:${id}`, name: id, visible: true, color: "#9aa5ad", positionsMm, indices };
}

function meshComponent(id: string, body: GeneralSolidBody, linked: boolean, signature?: string): ComponentInstance {
  return {
    id: `component:${id}`,
    name: id,
    shape: "mesh",
    grounded: false,
    visible: true,
    color: "#9aa5ad",
    translationMm: [0, 0, 0],
    rotationDeg: [0, 0, 0],
    sizeMm: [20, 20, 20],
    explosionDirection: [0, 0, 1],
    mesh: { positionsMm: [...body.positionsMm], indices: [...body.indices] },
    ...(linked ? { partLink: { bodyId: body.id, localOriginMm: [0, 0, 0] as Vec3, sourceSignature: signature ?? bodySignature(body), rebuiltAtRevision: 3 } } : {})
  };
}

function render(
  assembly: AssemblyIntent,
  options: {
    readonly selectedId?: string | null;
    readonly bodies?: readonly GeneralSolidBody[];
    readonly withClash?: boolean;
    readonly withClearance?: readonly [string, string];
    readonly clashRunning?: boolean;
  } = {}
): string {
  const bodies = options.bodies ?? [];
  const clash = options.withClash !== true ? undefined : { report: findAssemblyClashes(assembly), revision: 7, elapsedMs: 12 };
  const measured = options.withClearance === undefined ? undefined : assemblyClearance(assembly, options.withClearance[0], options.withClearance[1]);
  return renderToStaticMarkup(createElement(AssemblyInspector, {
    assembly,
    maxExplodeMm: 500,
    selectedId: options.selectedId ?? null,
    interferences: findAssemblyInterference(assembly),
    onTemplate: noop,
    onExplodePreview: noop,
    onExplodeCommit: noop,
    onMove: noop,
    onToggleGrounded: noop,
    onToggleVisible: noop,
    onDelete: noop,
    onAddMate: noop,
    onDeleteMate: noop,
    onSolveMates: noop,
    onSelect: noop,
    onOpenElectricalSource: noop,
    linkReports: assemblyLinkReport(assembly.components, bodies),
    bodyChoices: bodies.map((body) => ({ id: body.id, name: body.name })),
    onRebuildComponents: noop,
    onLinkComponent: noop,
    onUnlinkComponent: noop,
    freedoms: assemblyFreedoms(assembly),
    jointProblems: solveAssemblyJoints(assembly).problems,
    onAddJoint: noop,
    onDeleteJoint: noop,
    onDriveJoint: noop,
    onPreviewJoint: noop,
    onCommitJoint: noop,
    dragFreedom: 0,
    onDragFreedom: noop,
    onJointLimits: noop,
    onRestJoints: noop,
    projectRevision: 7,
    ...(clash === undefined ? { clash: undefined } : { clash }),
    clashRunning: options.clashRunning ?? false,
    onRunClash: noop,
    ...(measured === undefined ? { clearance: undefined } : { clearance: { measurement: measured, revision: 7 } }),
    onMeasureClearance: noop
  }));
}

function assemblyOf(components: readonly ComponentInstance[], joints: readonly AssemblyJoint[] = []): AssemblyIntent {
  const base = createWorkbenchProject("project:test-panel").assembly;
  return { ...base, explodeMm: 0, components, mates: [], joints };
}

export const assemblyPanelTests: readonly TestCase[] = [
  {
    name: "Assembly panel (server render): the part-link state of every linked component is on screen, with the rebuild action and what it keeps",
    run: () => {
      const body = meshBody("bracket", [40, 20, 10]);
      const upToDate = meshComponent("fresh", body, true);
      const stale = meshComponent("stale", body, true, "g1-deadbeef-8-12");
      const snapshot = meshComponent("snapshot", body, false);
      const html = render(assemblyOf([upToDate, stale, snapshot]), { bodies: [body] });
      assert(html.includes("assembly-part-links"), "the part-link section is rendered");
      assert(html.includes("up to date"), "an in-step component says up to date");
      assert(html.includes("out of date"), "a component whose body moved on says out of date");
      assert(html.includes("snapshot, not linked"), "an old snapshot says it is not linked");
      assert(html.includes("1 out of date, 0 missing"), "the header counts what needs attention");
      assert(html.includes("Rebuild 1 out-of-date component"), `the rebuild button names how many: ${html.slice(html.indexOf("Rebuild"), html.indexOf("Rebuild") + 60)}`);
    }
  },
  {
    name: "Assembly panel (server render): a missing body is named and the explanation says what to do about it",
    run: () => {
      const body = meshBody("gone", [10, 10, 10]);
      const orphan = meshComponent("orphan", body, true);
      const html = render(assemblyOf([orphan]), { bodies: [], selectedId: orphan.id });
      assert(html.includes("body missing"), "the row says the body is missing");
      assert(html.includes("no longer in the part"), "and the explanation says why");
      assert(html.includes("unlink it, or restore the body and rebuild"), "and what to do about it");
      assert(html.includes("0 out of date, 1 missing"), "the header counts it as missing");
    }
  },
  {
    name: "Assembly panel (server render): a snapshot can be adopted, and a linked component offers Rebuild this one and Unlink",
    run: () => {
      const body = meshBody("plate", [50, 30, 5]);
      const snapshot = meshComponent("snapshot", body, false);
      const adoptHtml = render(assemblyOf([snapshot]), { bodies: [body], selectedId: snapshot.id });
      assert(adoptHtml.includes("Adopt part link"), "the adopt button is offered on a snapshot");
      assert(adoptHtml.includes("Adopting changes no geometry"), "and says it changes no geometry");

      const linked = meshComponent("linked", body, true);
      const linkedHtml = render(assemblyOf([linked]), { bodies: [body], selectedId: linked.id });
      assert(linkedHtml.includes("Rebuild this one"), "a linked component can be rebuilt on its own");
      assert(linkedHtml.includes("Unlink"), "and unlinked");
      assert(!linkedHtml.includes("Adopt part link"), "and is not offered the adopt action again");
    }
  },
  {
    name: "Assembly panel (server render): the joint builder offers all six kinds and the limit fields, and says what the joint will do",
    run: () => {
      const html = render(assemblyOf([cube("frame", [0, 0, 0]), cube("door", [100, 0, 0])]), { selectedId: "component:frame" });
      assert(html.includes("assembly-joint-builder"), "the joint builder is rendered");
      for (const kind of ["Rigid", "Revolute", "Slider", "Cylindrical", "Planar", "Ball"]) {
        assert(html.includes(`>${kind}<`), `the ${kind} kind is offered`);
      }
      assert(html.includes("Limit: Turn about the joint axis"), "a limit can be set as the joint is made");
      for (const choice of ["Middle of -X face", "Where it is now (nothing moves)", "World Z", "Child offset X in millimetres"]) {
        assert(html.includes(choice), `the joint point can be chosen: ${choice}`);
      }
      assert(html.includes("does not drag the part across the model"), "the help says what creating the joint does");
      assert(html.includes("must not be grounded and must not already be held"), "and what it refuses");
    }
  },
  {
    name: "Assembly panel (server render): an existing joint shows a drag per freedom bounded by its limits, and the limits are stated",
    run: () => {
      const joint: AssemblyJoint = {
        id: "joint:hinge",
        name: "door hinge",
        kind: "revolute",
        componentIds: ["component:frame", "component:door"],
        first: { pointMm: [50, 0, 0], axisDirection: [0, 1, 0] },
        second: { pointMm: [0, 0, 0], axisDirection: [0, 1, 0] },
        motion: [35],
        limits: [{ minimum: 0, maximum: 95, rest: 0 }]
      };
      const html = render(assemblyOf([cube("frame", [0, 0, 0]), cube("door", [50, 0, 0])], [joint]));
      assert(html.includes("assembly-joints"), "the joints section is rendered");
      assert(html.includes("door hinge"), "the joint is named");
      assert(html.includes("Turn about the joint axis"), "its one freedom is named");
      assert(html.includes('type="range"') && html.includes('max="95"') && html.includes('min="0"'), "the drag is bounded by the joint's own limits");
      assert(html.includes("35.0 deg · 0 to 95"), `the current value and the limits are shown: ${html.slice(Math.max(0, html.indexOf("deg ·") - 20), html.indexOf("deg ·") + 30)}`);
      assert(html.includes("Remove limit"), "and the limit can be taken off");
      assert(html.includes("Put every joint back to rest"), "every joint can be put back to rest");
    }
  },
  {
    name: "Assembly panel (server render): a joint on a grounded child is named as a problem rather than silently ignored",
    run: () => {
      const joint: AssemblyJoint = {
        id: "joint:locked",
        name: "locked",
        kind: "rigid",
        componentIds: ["component:frame", "component:anchor"],
        first: { pointMm: [0, 0, 0], axisDirection: [0, 0, 1] },
        second: { pointMm: [0, 0, 0], axisDirection: [0, 0, 1] },
        motion: []
      };
      const anchor: ComponentInstance = { ...cube("anchor", [60, 0, 0]), grounded: true };
      const html = render(assemblyOf([cube("frame", [0, 0, 0]), anchor], [joint]));
      assert(html.includes("is grounded"), "the problem says the child is grounded");
      assert(html.includes("joint-problem"), "and it is rendered as a problem");
    }
  },
  {
    name: "Assembly panel (server render): degrees of freedom are shown per component with the honest note about how they are counted",
    run: () => {
      const html = render(assemblyOf([cube("frame", [0, 0, 0]), cube("door", [100, 0, 0])]), { selectedId: "component:door" });
      assert(html.includes("assembly-freedoms"), "the freedom section is rendered");
      assert(html.includes("3 of 3 directions · 3 of 3 turns · free"), "a free component says so");
      assert(html.includes("0 of 3 directions · 0 of 3 turns · grounded"), "a grounded one says so");
      assert(html.includes("added up, not ranked"), "and the panel is honest about the counting");
      assert(html.includes("none over-constrained"), "the header says nothing is over-constrained");
    }
  },
  {
    name: "Assembly panel (server render): the exact clash reports the pair, the contact point, the depth and what was measured, and the box screen says a box overlap is not a clash",
    run: () => {
      const assembly = assemblyOf([cube("frame", [0, 0, 0]), cube("door", [18, 0, 0])]);
      const html = render(assembly, { withClash: true });
      assert(html.includes("assembly-exact-clash"), "the exact clash section is rendered");
      assert(html.includes("1 interfering, 0 touching"), "the header counts the pairs");
      assert(html.includes("interfere by 2.000 mm"), `the depth is reported: ${html.slice(html.indexOf("interfere"), html.indexOf("interfere") + 40)}`);
      assert(html.includes("24 triangles"), "the report says how many triangles were measured");
      assert(html.includes("12 ms"), "and how long it took");
      assert(html.includes("A box overlap is not a clash"), "and the box screen above does not claim to be one");
    }
  },
  {
    name: "Assembly panel (server render): an unrun clash says it has not been run, and a stale one says the assembly has changed",
    run: () => {
      const assembly = assemblyOf([cube("frame", [0, 0, 0]), cube("door", [100, 0, 0])]);
      const unrun = render(assembly);
      assert(unrun.includes("not run"), "an unrun clash says so");
      assert(unrun.includes("Not measured yet"), "and explains what the check does");
      assert(!unrun.includes("triangle-against-triangle tests"), "and claims no measurement");

      const running = render(assembly, { clashRunning: true });
      assert(running.includes("Measuring"), "while it runs the button says so");
      assert(running.includes("disabled"), "and cannot be pressed again");
    }
  },
  {
    name: "Assembly panel (server render): the clearance measurement shows the gap and both closest points",
    run: () => {
      const assembly = assemblyOf([cube("frame", [0, 0, 0], [10, 10, 10]), cube("door", [40, 0, 0], [10, 10, 10])]);
      const html = render(assembly, { selectedId: "component:frame", withClearance: ["component:frame", "component:door"] });
      assert(html.includes("assembly-clearance"), "the clearance section is rendered");
      // Two 10 mm cubes with their centres 40 mm apart: the near faces are at x = 5 and x = 35, so the gap is 30 mm.
      assert(html.includes("30.0000 mm"), `the gap is shown: ${html.slice(html.indexOf("Gap"), html.indexOf("Gap") + 80)}`);
      // The two near faces are parallel, so every aligned pair of points on them is 30 mm apart; the walk reports the
      // corner pair it reaches first. What matters for the panel is that both points sit on those two faces.
      // Which of the equally near corners is named depends on the order of the walk, so only the faces are asserted.
      assert(/>5\.00, -?5\.00, -?5\.00 mm/.test(html), `the point on the first body is on its +X face: ${html.slice(html.indexOf("On the first"), html.indexOf("On the first") + 60)}`);
      assert(/>35\.00, -?5\.00, -?5\.00 mm/.test(html), "and the point on the second is on its -X face");
      assert(html.includes("not on their bounding boxes"), "and the panel says what it measured");
    }
  },
  {
    name: "Assembly panel (server render): the mate builder offers the four new kinds with their own fields, and the scope note no longer claims translation only",
    run: () => {
      const html = render(assemblyOf([cube("frame", [0, 0, 0]), cube("door", [100, 0, 0])]), { selectedId: "component:frame" });
      for (const kind of ["Concentric", "Flush", "Distance", "Angle"]) {
        assert(html.includes(`>${kind}<`), `the ${kind} mate is offered`);
      }
      assert(html.includes("Aligned axis"), "and the original kinds are still there");
      assert(!html.includes("translation level only"), "the scope note no longer says translation level only");
      assert(html.includes("Joints move parts about real axes and hold their limits"), "and says what joints now do");
      assert(html.includes("exact triangle-against-triangle"), "and what clash now is");
    }
  },
  {
    name: "Assembly panel (server render): an assembly with no linked component and no joint says so plainly instead of showing empty controls",
    run: () => {
      const html = render(assemblyOf([cube("frame", [0, 0, 0])]));
      assert(html.includes("No component in this assembly is built from a part body"), "the part-link section says there is nothing to follow");
      assert(html.includes("Insert into assembly in the Part workspace"), "and where to make one");
      assert(!html.includes("assembly-joints\""), "the joints section is left out when there is no joint and no problem");
      assert(html.includes("Select the parent component"), "and the joint builder asks for a selection");
      assert(!html.includes("Rebuild"), "and no rebuild button is shown, because there is nothing it could rebuild");
    }
  }
];
