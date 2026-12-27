import {
  applyWorkbenchOperation,
  assemblyFreedoms,
  createWorkbenchProject,
  driveAssemblyJoint,
  jointFreedoms,
  jointOriginsFor,
  rotationFromEulerDeg,
  rotateVector,
  solveAssemblyJoints,
  validateWorkbenchProject,
  type AssemblyIntent,
  type AssemblyJoint,
  type AssemblyJointKind,
  type AssemblyMate,
  type ComponentInstance,
  type Vec3,
  type WorkbenchProject
} from "../packages/workbench-core/src/index.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

function part(id: string, translationMm: Vec3, grounded = false): ComponentInstance {
  return {
    id: `component:${id}`,
    name: id,
    shape: "box",
    grounded,
    visible: true,
    color: "#aab2b8",
    translationMm,
    rotationDeg: [0, 0, 0],
    sizeMm: [20, 20, 20],
    explosionDirection: [0, 0, 1]
  };
}

function assemblyOf(components: readonly ComponentInstance[], joints: readonly AssemblyJoint[] = [], mates: readonly AssemblyMate[] = []): AssemblyIntent {
  const base = createWorkbenchProject("project:test-joints").assembly;
  return { ...base, explodeMm: 0, components, mates, joints };
}

function joint(
  id: string,
  kind: AssemblyJointKind,
  parentId: string,
  childId: string,
  options: {
    readonly firstPointMm?: Vec3;
    readonly secondPointMm?: Vec3;
    readonly axis?: Vec3;
    readonly motion?: readonly number[];
    readonly limits?: readonly ({ readonly minimum: number; readonly maximum: number; readonly rest: number } | null)[];
  } = {}
): AssemblyJoint {
  const axis = options.axis ?? [0, 0, 1];
  return {
    id: `joint:${id}`,
    name: id,
    kind,
    componentIds: [`component:${parentId}`, `component:${childId}`],
    first: { pointMm: options.firstPointMm ?? [0, 0, 0], axisDirection: axis },
    second: { pointMm: options.secondPointMm ?? [0, 0, 0], axisDirection: axis },
    motion: options.motion ?? jointFreedoms(kind).map(() => 0),
    ...(options.limits === undefined ? {} : { limits: options.limits })
  };
}

function placed(assembly: AssemblyIntent, id: string): ComponentInstance {
  return solveAssemblyJoints(assembly).components.find((component) => component.id === `component:${id}`)!;
}

/** Where a point of a component's own frame ends up in the world, after the joints have been solved. */
function worldPoint(component: ComponentInstance, localMm: Vec3): Vec3 {
  const turned = rotateVector(rotationFromEulerDeg(component.rotationDeg), localMm);
  return [turned[0] + component.translationMm[0], turned[1] + component.translationMm[1], turned[2] + component.translationMm[2]];
}

function must(result: ReturnType<typeof applyWorkbenchOperation>): WorkbenchProject {
  if (!result.ok) throw new Error(result.diagnostics[0]?.message ?? "the operation failed");
  return result.value.project;
}

let serial = 0;

/** A project whose assembly is exactly these components, joints and mates. */
function projectOf(components: readonly ComponentInstance[], joints: readonly AssemblyJoint[] = [], mates: readonly AssemblyMate[] = []): WorkbenchProject {
  const base = createWorkbenchProject("project:test-joint-edits");
  return { ...base, assembly: { ...assemblyOf(components, joints, mates) } };
}

type Edit = Parameters<typeof applyWorkbenchOperation>[1] extends infer Operation ? Operation extends { readonly operationId: string; readonly expectedRevision: number } ? Omit<Operation, "operationId" | "expectedRevision"> : never : never;

function apply(project: WorkbenchProject, edit: Edit) {
  serial += 1;
  return applyWorkbenchOperation(project, { ...edit, operationId: `operation:joint-edit-${serial}`, expectedRevision: project.revision } as Parameters<typeof applyWorkbenchOperation>[1]);
}

function positionOf(project: WorkbenchProject, id: string): string {
  return project.assembly.components.find((component) => component.id === `component:${id}`)!.translationMm.map((value) => Math.round(value * 1e6) / 1e6).join();
}

export const assemblyJointTests: readonly TestCase[] = [
  {
    name: "a rigid joint locks its child onto the parent's joint origin and leaves it no freedom at all",
    run: () => {
      const assembly = assemblyOf(
        [part("base", [0, 0, 0], true), part("bracket", [500, -300, 120])],
        [joint("lock", "rigid", "base", "bracket", { firstPointMm: [30, 0, 10] })]
      );
      const bracket = placed(assembly, "bracket");
      equal(bracket.translationMm.join(), "30,0,10", "the child's own joint origin lands on the parent's");
      equal(bracket.rotationDeg.join(), "0,0,0", "and it takes the parent's orientation");
      const freedoms = assemblyFreedoms(assembly);
      const report = freedoms.find((entry) => entry.componentId === "component:bracket")!;
      equal(report.translation, 0, "a rigid joint leaves no direction to move in");
      equal(report.rotation, 0, "and no turn");
      assert(report.explanation.includes("no freedom at all"), report.explanation);
      equal(freedoms.find((entry) => entry.componentId === "component:base")!.state, "grounded", "the grounded parent reports grounded");
    }
  },
  {
    name: "a revolute joint turns its child about the joint axis and nothing else",
    run: () => {
      // The hinge runs along the parent's local Y at the point (50, 0, 0). A quarter turn must swing a point that
      // starts 40 mm along +X of the child onto -Z of the hinge, and must not move the child along the hinge.
      const assembly = assemblyOf(
        [part("frame", [0, 0, 0], true), part("door", [0, 0, 0])],
        [joint("hinge", "revolute", "frame", "door", { firstPointMm: [50, 0, 0], axis: [0, 1, 0], motion: [90] })]
      );
      const door = placed(assembly, "door");
      const tip = worldPoint(door, [40, 0, 0]);
      near(tip[0]!, 50, 1e-9, "the tip has swung off the +X direction entirely");
      near(tip[1]!, 0, 1e-9, "and stays on the hinge line in Y");
      near(tip[2]!, -40, 1e-9, "landing 40 mm below the hinge, which is a quarter turn about +Y");
      near(door.translationMm[0]!, 50, 1e-9, "the door's own origin sits on the hinge point");
      near(door.translationMm[1]!, 0, 1e-9, "the door's own origin sits on the hinge point");
      near(door.translationMm[2]!, 0, 1e-9, "the door's own origin sits on the hinge point");

      const back = placed({ ...assembly, joints: [{ ...assembly.joints![0]!, motion: [0] }] }, "door");
      equal(back.rotationDeg.join(), "0,0,0", "at zero the child is not turned at all");

      const freedoms = assemblyFreedoms(assembly).find((entry) => entry.componentId === "component:door")!;
      equal(freedoms.rotation, 1, "a revolute joint leaves one turn");
      equal(freedoms.translation, 0, "and no direction to move in");
      assert(freedoms.explanation.includes("revolute joint hinge"), freedoms.explanation);
    }
  },
  {
    name: "a slider joint moves its child along the joint axis only, and a cylindrical joint adds the turn",
    run: () => {
      const slider = assemblyOf(
        [part("rail", [0, 0, 0], true), part("carriage", [0, 0, 0])],
        [joint("travel", "slider", "rail", "carriage", { axis: [1, 0, 0], motion: [75] })]
      );
      const carriage = placed(slider, "carriage");
      equal(carriage.translationMm.join(), "75,0,0", "the carriage slid 75 mm along the rail axis and nowhere else");
      equal(carriage.rotationDeg.join(), "0,0,0", "and did not turn");
      const sliderFreedom = assemblyFreedoms(slider).find((entry) => entry.componentId === "component:carriage")!;
      equal(sliderFreedom.translation, 1, "a slider leaves one direction");
      equal(sliderFreedom.rotation, 0, "and no turn");

      const cylindrical = assemblyOf(
        [part("shaft", [0, 0, 0], true), part("sleeve", [0, 0, 0])],
        [joint("spin", "cylindrical", "shaft", "sleeve", { axis: [0, 0, 1], motion: [90, 12] })]
      );
      const sleeve = placed(cylindrical, "sleeve");
      equal(sleeve.translationMm.join(), "0,0,12", "the sleeve slid 12 mm along Z");
      const arm = worldPoint(sleeve, [10, 0, 0]);
      near(arm[0]!, 0, 1e-9, "and a quarter turn about Z put its arm on +Y");
      near(arm[1]!, 10, 1e-9, "and a quarter turn about Z put its arm on +Y");
      near(arm[2]!, 12, 1e-9, "at the slid height");
      const cylindricalFreedom = assemblyFreedoms(cylindrical).find((entry) => entry.componentId === "component:sleeve")!;
      equal(cylindricalFreedom.translation, 1, "a cylindrical joint leaves one direction");
      equal(cylindricalFreedom.rotation, 1, "and one turn");
    }
  },
  {
    name: "a planar joint slides across its axis and spins about it but never along it, and a ball joint only turns",
    run: () => {
      const planar = assemblyOf(
        [part("table", [0, 0, 0], true), part("puck", [0, 0, 0])],
        [joint("glide", "planar", "table", "puck", { axis: [0, 0, 1], motion: [30, -20, 45] })]
      );
      const puck = placed(planar, "puck");
      near(puck.translationMm[2]!, 0, 1e-9, "a planar joint never lifts its child off the plane");
      near(Math.hypot(puck.translationMm[0]!, puck.translationMm[1]!), Math.hypot(30, 20), 1e-9, "and it moved the asked-for distance inside the plane");
      const planarFreedom = assemblyFreedoms(planar).find((entry) => entry.componentId === "component:puck")!;
      equal(planarFreedom.translation, 2, "a planar joint leaves two directions");
      equal(planarFreedom.rotation, 1, "and one turn");

      const ball = assemblyOf(
        [part("socket", [0, 0, 0], true), part("rod", [0, 0, 0])],
        [joint("ball", "ball", "socket", "rod", { firstPointMm: [10, 20, 30], axis: [0, 0, 1], motion: [10, 20, 30] })]
      );
      const rod = placed(ball, "rod");
      equal(rod.translationMm.join(), "10,20,30", "a ball joint holds its child's origin on the socket point");
      assert(rod.rotationDeg.some((value) => Math.abs(value) > 1), `and turns it: ${rod.rotationDeg.join(", ")}`);
      const ballFreedom = assemblyFreedoms(ball).find((entry) => entry.componentId === "component:rod")!;
      equal(ballFreedom.translation, 0, "a ball joint leaves no direction to move in");
      equal(ballFreedom.rotation, 3, "and three turns");
    }
  },
  {
    name: "joint limits hold a drag at the stop and say what was asked for and what was used",
    run: () => {
      const assembly = assemblyOf(
        [part("frame", [0, 0, 0], true), part("lid", [0, 0, 0])],
        [joint("hinge", "revolute", "frame", "lid", { axis: [0, 1, 0], limits: [{ minimum: 0, maximum: 95, rest: 10 }] })]
      );
      const inside = driveAssemblyJoint(assembly, "joint:hinge", [60]);
      equal(inside.stops.length, 0, "a drag inside the limits is not held back");
      equal(inside.joints[0]!.motion.join(), "60", "and the joint takes the value asked for");

      const past = driveAssemblyJoint(assembly, "joint:hinge", [140]);
      equal(past.joints[0]!.motion.join(), "95", "a drag past the stop leaves the joint resting on the stop");
      equal(past.stops.length, 1, "and the stop is reported");
      equal(past.stops[0]!.requested, 140, "with the angle that was asked for");
      equal(past.stops[0]!.used, 95, "and the angle that was used");
      equal(past.stops[0]!.unit, "deg", "in degrees");

      const under = driveAssemblyJoint(assembly, "joint:hinge", [-30]);
      equal(under.joints[0]!.motion.join(), "0", "and the lower stop holds just the same");

      const bothLimits = driveAssemblyJoint(
        assemblyOf(
          [part("shaft", [0, 0, 0], true), part("sleeve", [0, 0, 0])],
          [joint("spin", "cylindrical", "shaft", "sleeve", { axis: [0, 0, 1], limits: [null, { minimum: -5, maximum: 5, rest: 0 }] })]
        ),
        "joint:spin",
        [720, 50]
      );
      equal(bothLimits.joints[0]!.motion.join(), "720,5", "a freedom left free is not clamped while its neighbour is");
      equal(bothLimits.stops.length, 1, "only the limited freedom reports a stop");
      equal(bothLimits.stops[0]!.unit, "mm", "and it is the travel, in millimetres");
    }
  },
  {
    name: "a chain of joints carries a whole sub-assembly, and a joint onto a grounded or already-held component says why it did not apply",
    run: () => {
      const chain = assemblyOf(
        [part("base", [100, 0, 0], true), part("arm", [0, 0, 0]), part("hand", [0, 0, 0])],
        [
          joint("shoulder", "slider", "base", "arm", { axis: [1, 0, 0], motion: [50] }),
          joint("wrist", "slider", "arm", "hand", { axis: [1, 0, 0], motion: [20] })
        ]
      );
      const solved = solveAssemblyJoints(chain);
      equal(solved.problems.length, 0, "a clean chain reports no problems");
      equal(solved.components[1]!.translationMm.join(), "150,0,0", "the arm follows the grounded base plus its own travel");
      equal(solved.components[2]!.translationMm.join(), "170,0,0", "and the hand follows the arm");

      const grounded = solveAssemblyJoints(assemblyOf(
        [part("base", [0, 0, 0], true), part("pinned", [60, 0, 0], true)],
        [joint("lock", "rigid", "base", "pinned")]
      ));
      equal(grounded.problems.length, 1, "a joint that would move a grounded component is a problem");
      equal(grounded.problems[0]!.kind, "grounded-child", "named as such");
      assert(grounded.problems[0]!.message.includes("is grounded"), grounded.problems[0]!.message);
      equal(grounded.components[1]!.translationMm.join(), "60,0,0", "and the grounded component did not move");

      const doubled = solveAssemblyJoints(assemblyOf(
        [part("left", [0, 0, 0], true), part("right", [100, 0, 0], true), part("middle", [0, 0, 0])],
        [joint("first", "slider", "left", "middle", { axis: [1, 0, 0] }), joint("second", "slider", "right", "middle", { axis: [1, 0, 0] })]
      ));
      equal(doubled.problems.length, 1, "the second joint on one component is a problem");
      equal(doubled.problems[0]!.kind, "over-constrained", "named as over-constrained");
      assert(doubled.problems[0]!.message.includes("already held by first"), doubled.problems[0]!.message);
      equal(doubled.components[2]!.translationMm.join(), "0,0,0", "and the first joint, not the second, decided where the middle went");
    }
  },
  {
    name: "a ring of joints with nothing grounded in it is named in words instead of being guessed at",
    run: () => {
      const ring = solveAssemblyJoints(assemblyOf(
        [part("a", [0, 0, 0]), part("b", [40, 0, 0]), part("c", [80, 0, 0])],
        [
          joint("ab", "slider", "a", "b", { axis: [1, 0, 0] }),
          joint("bc", "slider", "b", "c", { axis: [1, 0, 0] }),
          joint("ca", "slider", "c", "a", { axis: [1, 0, 0] })
        ]
      ));
      equal(ring.problems.length, 1, "exactly one problem is reported for the ring");
      equal(ring.problems[0]!.kind, "closed-loop", "and it is named a closed loop");
      assert(ring.problems[0]!.message.includes("ring of joints"), ring.problems[0]!.message);
      assert(ring.problems[0]!.message.includes("Ground one component"), ring.problems[0]!.message);
    }
  },
  {
    name: "a component held by a joint and a mate at once is reported over-constrained, naming both",
    run: () => {
      const assembly = assemblyOf(
        [part("base", [0, 0, 0], true), part("arm", [0, 0, 0])],
        [joint("hinge", "revolute", "base", "arm", { axis: [0, 1, 0] })],
        [{ id: "mate:also", name: "also mated", kind: "coincident-origin", componentIds: ["component:base", "component:arm"], status: "satisfied" }]
      );
      const report = assemblyFreedoms(assembly).find((entry) => entry.componentId === "component:arm")!;
      equal(report.state, "over-constrained", "the component is over-constrained");
      assert(report.explanation.includes("hinge"), report.explanation);
      assert(report.explanation.includes("also mated"), report.explanation);
      assert(report.explanation.includes("remove all but one"), report.explanation);
    }
  },
  {
    name: "mates that remove more freedoms than a component has are reported over-constrained in words",
    run: () => {
      const mates: readonly AssemblyMate[] = [
        { id: "mate:one", name: "coincident", kind: "coincident-origin", componentIds: ["component:base", "component:arm"], status: "satisfied" },
        { id: "mate:two", name: "distance", kind: "distance", componentIds: ["component:base", "component:arm"], axis: "x", valueMm: 20, status: "satisfied" }
      ];
      const report = assemblyFreedoms(assemblyOf([part("base", [0, 0, 0], true), part("arm", [0, 0, 0])], [], mates))
        .find((entry) => entry.componentId === "component:arm")!;
      equal(report.state, "over-constrained", "four removed translations is one too many");
      assert(report.explanation.includes("4 of its 3 directions"), report.explanation);
      assert(report.explanation.includes("coincident, distance"), report.explanation);
    }
  },
  {
    name: "joints survive the project reducer: creating one assembles it, driving it moves the child, resting it puts it back, and an old file without joints still loads",
    run: () => {
      const project = createWorkbenchProject("project:test-joint-ops");
      const withParts = must(applyWorkbenchOperation(project, {
        kind: "add-assembly-component",
        operationId: "operation:add-frame",
        expectedRevision: project.revision,
        component: part("frame", [0, 0, 0], true)
      }));
      const withChild = must(applyWorkbenchOperation(withParts, {
        kind: "add-assembly-component",
        operationId: "operation:add-lid",
        expectedRevision: withParts.revision,
        component: part("lid", [400, 400, 400])
      }));
      const created = must(applyWorkbenchOperation(withChild, {
        kind: "add-assembly-joint",
        operationId: "operation:add-hinge",
        expectedRevision: withChild.revision,
        joint: joint("hinge", "revolute", "frame", "lid", { firstPointMm: [60, 0, 0], axis: [0, 1, 0], limits: [{ minimum: 0, maximum: 95, rest: 15 }] })
      }));
      const lid = created.assembly.components.find((component) => component.id === "component:lid")!;
      equal(lid.translationMm.join(), "60,0,0", "creating the joint assembled the lid onto the hinge point");
      equal(created.assembly.joints?.length, 1, "and the joint is stored");
      assert(validateWorkbenchProject(created).ok, "the project with a joint validates");

      const driven = must(applyWorkbenchOperation(created, {
        kind: "set-assembly-joint-motion",
        operationId: "operation:drive",
        expectedRevision: created.revision,
        motion: [200],
        jointId: "joint:hinge"
      }));
      equal(driven.assembly.joints?.[0]?.motion.join(), "95", "driving past the stop leaves the joint on the stop");
      const openLid = driven.assembly.components.find((component) => component.id === "component:lid")!;
      assert(openLid.rotationDeg.some((value) => Math.abs(value) > 1), `the lid really turned: ${openLid.rotationDeg.join(", ")}`);

      const rested = must(applyWorkbenchOperation(driven, {
        kind: "rest-assembly-joints",
        operationId: "operation:rest",
        expectedRevision: driven.revision
      }));
      equal(rested.assembly.joints?.[0]?.motion.join(), "15", "resting puts every joint on its rest value");

      const deleted = must(applyWorkbenchOperation(rested, {
        kind: "delete-assembly-joint",
        operationId: "operation:delete",
        expectedRevision: rested.revision,
        jointId: "joint:hinge"
      }));
      equal(deleted.assembly.joints?.length, 0, "deleting the joint leaves none");
      equal(assemblyFreedoms(deleted.assembly).find((entry) => entry.componentId === "component:lid")!.state, "free", "and its child is free again");

      // A project saved before joints existed has no `joints` key at all; it must still validate and still solve.
      const legacy = { ...project, assembly: { ...project.assembly } };
      assert(!Object.hasOwn(legacy.assembly, "joints"), "the seeded assembly has no joints key");
      assert(validateWorkbenchProject(legacy).ok, "and a project without one still validates");
      equal(solveAssemblyJoints(legacy.assembly).movedIds.length, 0, "solving an assembly with no joints moves nothing");
    }
  },
  {
    name: "the new mates hold what they say: concentric and flush line the axes up, distance holds a gap and angle holds an angle",
    run: () => {
      // The seeded project already owns component:base and component:pin, so these two get names of their own.
      const project = createWorkbenchProject("project:test-new-mates");
      let current = must(applyWorkbenchOperation(project, {
        kind: "add-assembly-component",
        operationId: "operation:add-anchor",
        expectedRevision: project.revision,
        component: part("anchor", [0, 0, 0], true)
      }));
      current = must(applyWorkbenchOperation(current, {
        kind: "add-assembly-component",
        operationId: "operation:add-stud",
        expectedRevision: current.revision,
        component: { ...part("stud", [40, 70, 25]), rotationDeg: [0, 90, 0] }
      }));

      const concentric = must(applyWorkbenchOperation(current, {
        kind: "add-assembly-mate",
        operationId: "operation:concentric",
        expectedRevision: current.revision,
        mate: { id: "mate:bore", name: "bore", kind: "concentric", componentIds: ["component:anchor", "component:stud"], axis: "z", status: "satisfied" }
      }));
      const pin = concentric.assembly.components.find((component) => component.id === "component:stud")!;
      near(pin.translationMm[0]!, 0, 1e-6, "the pin moved onto the base's Z axis in X");
      near(pin.translationMm[1]!, 0, 1e-6, "and in Y");
      near(pin.translationMm[2]!, 25, 1e-6, "while its height along the axis is untouched");
      const pinAxis = rotateVector(rotationFromEulerDeg(pin.rotationDeg), [0, 0, 1]);
      near(Math.abs(pinAxis[2]!), 1, 1e-6, `and its own Z axis is now parallel to the base's: ${pinAxis.join(", ")}`);
      equal(concentric.assembly.mates.find((mate) => mate.id === "mate:bore")!.status, "satisfied", "and the mate reports satisfied");

      const distance = must(applyWorkbenchOperation(current, {
        kind: "add-assembly-mate",
        operationId: "operation:distance",
        expectedRevision: current.revision,
        mate: { id: "mate:gap", name: "gap", kind: "distance", componentIds: ["component:anchor", "component:stud"], axis: "x", valueMm: 35, status: "satisfied" }
      }));
      const spaced = distance.assembly.components.find((component) => component.id === "component:stud")!;
      near(spaced.translationMm[0]!, 35, 1e-6, "a distance mate holds the gap along its axis");
      near(spaced.translationMm[1]!, 70, 1e-6, "and leaves the other coordinates alone");
      equal(distance.assembly.mates.find((mate) => mate.id === "mate:gap")!.status, "satisfied", "and reports satisfied");

      const angle = must(applyWorkbenchOperation(current, {
        kind: "add-assembly-mate",
        operationId: "operation:angle",
        expectedRevision: current.revision,
        mate: { id: "mate:tilt", name: "tilt", kind: "angle", componentIds: ["component:anchor", "component:stud"], axis: "z", valueDeg: 30, status: "satisfied" }
      }));
      const tilted = angle.assembly.components.find((component) => component.id === "component:stud")!;
      const tiltedAxis = rotateVector(rotationFromEulerDeg(tilted.rotationDeg), [0, 0, 1]);
      near(Math.acos(Math.min(1, Math.max(-1, tiltedAxis[2]!))) * 180 / Math.PI, 30, 1e-4, "an angle mate holds the angle between the two axes");
      equal(angle.assembly.mates.find((mate) => mate.id === "mate:tilt")!.status, "satisfied", "and reports satisfied");

      const flush = must(applyWorkbenchOperation(current, {
        kind: "add-assembly-mate",
        operationId: "operation:flush",
        expectedRevision: current.revision,
        mate: { id: "mate:face", name: "face", kind: "flush", componentIds: ["component:anchor", "component:stud"], axis: "z", status: "satisfied" }
      }));
      const levelled = flush.assembly.components.find((component) => component.id === "component:stud")!;
      near(levelled.translationMm[2]!, 0, 1e-6, "a flush mate levels the second origin along the axis");
      near(levelled.translationMm[0]!, 40, 1e-6, "and leaves the other coordinates alone");
      const levelledAxis = rotateVector(rotationFromEulerDeg(levelled.rotationDeg), [0, 0, 1]);
      near(levelledAxis[2]!, 1, 1e-6, `with the two axes pointing the same way: ${levelledAxis.join(", ")}`);
      equal(flush.assembly.mates.find((mate) => mate.id === "mate:face")!.status, "satisfied", "and reports satisfied");
    }
  },
  {
    name: "deleting a jointed component takes its joints with it, and the project still validates",
    run: () => {
      const project = projectOf(
        [part("base", [0, 0, 0], true), part("arm", [0, 0, 0]), part("spare", [90, 0, 0])],
        [joint("hinge", "revolute", "base", "arm")]
      );
      const result = apply(project, { kind: "delete-assembly-component", componentId: "component:arm" });
      assert(result.ok, result.ok ? "" : result.diagnostics[0]?.message ?? "");
      equal(result.value.project.assembly.joints?.length, 0, "the joint went with its child");
      assert(result.value.summary.includes("hinge"), result.value.summary);
      assert(validateWorkbenchProject(result.value.project).ok, "and nothing dangles");
    }
  },
  {
    name: "a typed move carries jointed children, and a jointed child only goes where its joint lets it",
    run: () => {
      const slider = projectOf(
        [part("rail", [0, 0, 0]), part("carriage", [0, 0, 0])],
        [joint("travel", "slider", "rail", "carriage", { axis: [1, 0, 0], limits: [{ minimum: 0, maximum: 100, rest: 0 }] })]
      );
      const carried = apply(slider, { kind: "set-component-translation", componentId: "component:rail", translationMm: [0, 40, 5] });
      assert(carried.ok, "moving the parent applies");
      equal(positionOf(carried.value.project, "carriage"), "0,40,5", "the carriage went with the rail");

      const pushed = apply(slider, { kind: "set-component-translation", componentId: "component:carriage", translationMm: [60, 70, 80] });
      assert(pushed.ok, "a move with a part along the slide applies");
      equal(positionOf(pushed.value.project, "carriage"), "60,0,0", "only the travel along the rail was taken");
      equal(pushed.value.project.assembly.joints![0]!.motion.join(), "60", "and it is stored as the joint's travel");
      assert(pushed.value.summary.includes("does not let it reach"), pushed.value.summary);

      const past = apply(slider, { kind: "set-component-translation", componentId: "component:carriage", translationMm: [500, 0, 0] });
      assert(past.ok, "a move past the stop applies");
      equal(positionOf(past.value.project, "carriage"), "100,0,0", "and rests on the stop");

      const sideways = apply(slider, { kind: "set-component-translation", componentId: "component:carriage", translationMm: [0, 70, 0] });
      assert(!sideways.ok, "a move the slide cannot take is refused rather than silently dropped");

      const locked = projectOf([part("frame", [0, 0, 0], true), part("panel", [0, 0, 0])], [joint("weld", "rigid", "frame", "panel")]);
      const refused = apply(locked, { kind: "set-component-translation", componentId: "component:panel", translationMm: [10, 0, 0] });
      assert(!refused.ok && refused.diagnostics[0]!.message.includes("rigid joint weld"), refused.ok ? "a rigid child moved" : refused.diagnostics[0]!.message);

      // A hinge about world Z at the origin, with the door's own origin 100 mm out along +X: typing a point on +Y is a
      // request for a quarter turn.
      const hinge = projectOf(
        [part("post", [0, 0, 0], true), part("leaf", [100, 0, 0])],
        [joint("pivot", "revolute", "post", "leaf", { secondPointMm: [-100, 0, 0] })]
      );
      const swung = apply(hinge, { kind: "set-component-translation", componentId: "component:leaf", translationMm: [0, 100, 0] });
      assert(swung.ok, swung.ok ? "" : swung.diagnostics[0]?.message ?? "");
      near(swung.value.project.assembly.joints![0]!.motion[0]!, 90, 1e-6, "a quarter turn");
      equal(positionOf(swung.value.project, "leaf"), "0,100,0", "with the door where it was asked to go");
    }
  },
  {
    name: "releasing a grounded child lets its joint take hold, and a mate cannot pull a jointed component away",
    run: () => {
      const waiting = projectOf([part("base", [0, 0, 0], true), part("pinned", [60, 0, 0], true)], [joint("lock", "rigid", "base", "pinned")]);
      const released = apply(waiting, { kind: "toggle-component-grounded", componentId: "component:pinned" });
      assert(released.ok, "releasing applies");
      equal(positionOf(released.value.project, "pinned"), "0,0,0", "and the joint now holds it");

      const held = projectOf([part("base", [0, 0, 0], true), part("arm", [0, 0, 0]), part("target", [200, 0, 0], true)], [joint("lock", "rigid", "base", "arm")]);
      const mated = apply(held, { kind: "add-assembly-mate", mate: { id: "mate:pull", name: "pull", kind: "coincident-origin", componentIds: ["component:target", "component:arm"], status: "satisfied" } });
      assert(mated.ok, mated.ok ? "" : mated.diagnostics[0]?.message ?? "");
      equal(positionOf(mated.value.project, "arm"), "0,0,0", "the joint decides where the arm is");
      equal(mated.value.project.assembly.mates[0]!.status, "conflict", "so the mate is reported as not holding");
      assert(mated.value.summary.includes("conflicts with a joint"), mated.value.summary);
    }
  },
  {
    name: "concentric, flush and distance are measured along the reference component's own axis, not the world's",
    run: () => {
      // The reference is turned a quarter turn about Y, so its local Z runs along world +X.
      const reference = { ...part("datum", [10, 20, 30], true), rotationDeg: [0, 90, 0] as Vec3 };
      const run = (kind: "concentric" | "flush" | "distance") => {
        const result = apply(projectOf([reference, part("moved", [100, 200, 300])]), {
          kind: "add-assembly-mate",
          mate: { id: "mate:m", name: "m", kind, componentIds: ["component:datum", "component:moved"], axis: "z", ...(kind === "distance" ? { valueMm: 45 } : {}), status: "satisfied" }
        });
        assert(result.ok, result.ok ? "" : result.diagnostics[0]?.message ?? "");
        equal(result.value.project.assembly.mates[0]!.status, "satisfied", `${kind} reports satisfied`);
        return positionOf(result.value.project, "moved");
      };
      equal(run("concentric"), "100,20,30", "concentric puts the origin on the reference's axis line, which runs along world X");
      equal(run("flush"), "10,200,300", "flush levels it along world X");
      equal(run("distance"), "55,200,300", "and distance holds 45 mm along world X");
    }
  },
  {
    name: "a mate holds only its follower, so the reference is not reported over-constrained by the mates that point at it",
    run: () => {
      const mates: readonly AssemblyMate[] = ["one", "two"].map((id, index): AssemblyMate => (
        { id: `mate:${id}`, name: id, kind: "coincident-origin", componentIds: ["component:hub", `component:spoke-${index}`], status: "satisfied" }));
      const rows = assemblyFreedoms(assemblyOf([part("hub", [0, 0, 0]), part("spoke-0", [0, 0, 0]), part("spoke-1", [0, 0, 0])], [], mates));
      const hub = rows.find((row) => row.componentId === "component:hub")!;
      equal(hub.state, "free", "the hub keeps all its freedoms");
      assert(hub.explanation.includes("reference for one, two"), hub.explanation);
      equal(rows.find((row) => row.componentId === "component:spoke-0")!.translation, 0, "while each spoke is held");
    }
  },
  {
    name: "a joint built from the parts as they stand moves nothing, then turns about the world axis it was given",
    run: () => {
      const frame = { ...part("frame", [500, 200, 100], true), rotationDeg: [0, 0, 30] as Vec3 };
      const door = { ...part("door", [800, 200, 100]), rotationDeg: [90, 0, 0] as Vec3 };
      // The hinge is on the door's own -X face, 10 mm from its centre, and runs along world Z.
      const origins = jointOriginsFor({ parent: frame, child: door, worldAxis: [0, 0, 1], childPointMm: [-10, 0, 0] });
      const hinge: AssemblyJoint = { id: "joint:h", name: "h", kind: "revolute", componentIds: [frame.id, door.id], ...origins, motion: [0] };
      const still = solveAssemblyJoints(assemblyOf([frame, door], [hinge]));
      equal(still.movedIds.length, 0, `nothing moves when the joint is made: ${still.notes.join("; ")}`);

      const turned = solveAssemblyJoints(assemblyOf([frame, door], [{ ...hinge, motion: [90] }])).components[1]!;
      const hingePoint = worldPoint(turned, [-10, 0, 0]);
      near(hingePoint[0]!, 790, 1e-5, "the hinge point stays put");
      near(hingePoint[1]!, 200, 1e-5, "the hinge point stays put");
      near(turned.translationMm[0]!, 790, 1e-5, "and the door's centre has swung a quarter turn about world Z around it");
      near(turned.translationMm[1]!, 210, 1e-5, "and the door's centre has swung a quarter turn about world Z around it");
      near(turned.translationMm[2]!, 100, 1e-5, "without rising");

      // Given a parent point instead, the child keeps its orientation and its joint point lands there.
      const snapped = jointOriginsFor({ parent: frame, child: door, worldAxis: [0, 0, 1], childPointMm: [-10, 0, 0], parentPointMm: [0, 0, 0] });
      const moved = solveAssemblyJoints(assemblyOf([frame, door], [{ ...hinge, ...snapped }])).components[1]!;
      near(worldPoint(moved, [-10, 0, 0])[0]!, 500, 1e-5, "the hinge point is on the frame's origin");
      near(worldPoint(moved, [-10, 0, 0])[1]!, 200, 1e-5, "the hinge point is on the frame's origin");
      near(moved.translationMm[0]!, 510, 1e-5, "and the door was not turned on the way");
      const project = apply(projectOf([frame, door]), { kind: "add-assembly-joint", joint: hinge });
      assert(project.ok, project.ok ? "" : project.diagnostics[0]?.message ?? "");
      assert(validateWorkbenchProject(JSON.parse(JSON.stringify(project.value.project))).ok, "a joint with reference directions saves and loads");
    }
  }
];
