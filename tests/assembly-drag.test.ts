import { draggableJoint, draggedMotion, jointDragHandle } from "../apps/studio-web/src/assembly-drag.js";
import { jointPointOf } from "../apps/studio-web/src/workspaces/AssemblyJointPanels.js";
import {
  applyPose,
  createWorkbenchProject,
  driveAssemblyJoint,
  poseOfPlacement,
  solveAssemblyJoints,
  type AssemblyIntent,
  type AssemblyJoint,
  type AssemblyJointKind,
  type ComponentInstance,
  type Vec3
} from "../packages/workbench-core/src/index.js";
import { buildAssemblyPreview } from "../packages/workbench-geometry/src/assembly.js";
import { assemblyClearance, componentLocalBounds, findAssemblyClashes } from "../packages/workbench-geometry/src/assembly-clash.js";
import { withAssemblyCheckMarks } from "../apps/studio-web/src/assembly-check-marks.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

function box(id: string, translationMm: Vec3, sizeMm: Vec3, grounded = false): ComponentInstance {
  return {
    id: `component:${id}`,
    name: id,
    shape: "box",
    grounded,
    visible: true,
    color: "#aab2b8",
    translationMm,
    rotationDeg: [0, 0, 0],
    sizeMm,
    explosionDirection: [0, 0, 1]
  };
}

/** A grounded frame with a door hung on it: the joint sits at the door's -X edge, 100 mm from the door's centre. */
function hung(kind: AssemblyJointKind, motion: readonly number[], limits?: AssemblyJoint["limits"]): AssemblyIntent {
  const base = createWorkbenchProject("project:test-drag").assembly;
  const joint: AssemblyJoint = {
    id: "joint:one",
    name: "one",
    kind,
    componentIds: ["component:frame", "component:door"],
    first: { pointMm: [0, 0, 0], axisDirection: [0, 0, 1], referenceDirection: [1, 0, 0] },
    second: { pointMm: [-100, 0, 0], axisDirection: [0, 0, 1], referenceDirection: [1, 0, 0] },
    motion,
    ...(limits === undefined ? {} : { limits })
  };
  const assembly: AssemblyIntent = {
    ...base,
    explodeMm: 0,
    mates: [],
    components: [box("frame", [0, 0, 0], [20, 20, 200], true), box("door", [100, 0, 0], [200, 20, 200])],
    joints: [joint]
  };
  const solved = solveAssemblyJoints(assembly);
  return { ...assembly, components: solved.components, joints: solved.joints };
}

/** Where a point of the door is, in the world. */
function doorPoint(assembly: AssemblyIntent, localMm: Vec3): Vec3 {
  const door = assembly.components.find((component) => component.id === "component:door")!;
  return applyPose(poseOfPlacement({ translationMm: door.translationMm, rotationDeg: door.rotationDeg }), localMm);
}

/** Pulls the arrow of one freedom `deltaMm` and returns where the anchor went and which way the arrow pointed. */
function pull(assembly: AssemblyIntent, index: number, deltaMm: number): { readonly moved: Vec3; readonly direction: Vec3; readonly motion: readonly number[] } {
  const joint = assembly.joints![0]!;
  const handle = jointDragHandle(assembly, joint, index)!;
  const motion = draggedMotion(joint, index, joint.motion, handle.motionPerMm, deltaMm, true);
  const driven = driveAssemblyJoint(assembly, joint.id, motion);
  // The anchor is carried with the door: find it in the door's frame before the pull and place it again after.
  const door = assembly.components[1]!;
  const local: Vec3 = [handle.anchorMm[0] - door.translationMm[0], handle.anchorMm[1] - door.translationMm[1], handle.anchorMm[2] - door.translationMm[2]];
  const rotationFree = door.rotationDeg.every((value) => value === 0);
  assert(rotationFree, "the door starts unturned in these cases");
  const after = doorPoint({ ...assembly, components: driven.components }, local);
  return { moved: [after[0] - handle.anchorMm[0], after[1] - handle.anchorMm[1], after[2] - handle.anchorMm[2]], direction: handle.directionMm, motion };
}

export const assemblyDragTests: readonly TestCase[] = [
  {
    name: "drag arrow: it works the selected joint, or the joint holding the selected part, and nothing else",
    run: () => {
      const assembly = hung("revolute", [0]);
      equal(draggableJoint(assembly, "joint:one")?.id, "joint:one", "the joint itself");
      equal(draggableJoint(assembly, "component:door")?.id, "joint:one", "the part it holds");
      equal(draggableJoint(assembly, "component:frame"), undefined, "the parent is not held by it");
      equal(draggableJoint(assembly, null), undefined, "and with nothing selected there is no arrow");
      equal(draggableJoint(hung("rigid", []), "component:door"), undefined, "a rigid joint has nothing to drag");
    }
  },
  {
    name: "drag arrow: pulling a hinge's arrow swings the door the way the arrow points, by the arc pulled",
    run: () => {
      const assembly = hung("revolute", [0]);
      const handle = jointDragHandle(assembly, assembly.joints![0]!, 0)!;
      // The door's centre is 100 mm from the hinge line, so a 10 mm pull is 10/100 radians, about 5.73 degrees.
      near(handle.motionPerMm, 180 / (Math.PI * 100), 1e-9, "degrees for each millimetre");
      near(handle.directionMm[1], 1, 1e-9, "the arrow points the way a positive turn about Z carries +X");
      const result = pull(assembly, 0, 10);
      near(result.motion[0]!, 5.7, 1e-9, "rounded to the fine step");
      assert(result.moved[1] > 9.8 && result.moved[1] < 10.1, `the door's centre went about 10 mm along the arrow: ${result.moved.join(", ")}`);
    }
  },
  {
    name: "drag arrow: a slider's arrow lies along its travel, a cylindrical joint has one for each freedom, a planar joint two travels",
    run: () => {
      const slider = pull(hung("slider", [0]), 0, 25);
      near(slider.direction[2], 1, 1e-9, "along the joint axis");
      near(slider.moved[2], 25, 1e-9, "millimetre for millimetre");

      const cylinder = hung("cylindrical", [0, 0]);
      near(jointDragHandle(cylinder, cylinder.joints![0]!, 1)!.directionMm[2], 1, 1e-9, "the travel of a cylindrical joint is along the axis");
      near(pull(cylinder, 1, -15).moved[2], -15, 1e-9, "and pulls back");

      const planar = hung("planar", [0, 0, 0]);
      near(pull(planar, 0, 12).moved[0], 12, 1e-9, "the first travel of a planar joint");
      near(pull(planar, 1, 12).moved[1], 12, 1e-9, "and the second, across it");
    }
  },
  {
    name: "drag arrow: each of a ball joint's three turns carries its arrow's anchor the way the arrow points",
    run: () => {
      const ball = hung("ball", [0, 0, 0]);
      for (const index of [0, 1, 2]) {
        const result = pull(ball, index, 4);
        const along = result.moved[0] * result.direction[0] + result.moved[1] * result.direction[1] + result.moved[2] * result.direction[2];
        assert(along > 3.5, `turn ${index} moves its anchor along its arrow: ${along.toFixed(2)} of ${Math.hypot(...result.moved).toFixed(2)} mm`);
      }
    }
  },
  {
    name: "drag arrow: a pull past a limit stops at the limit, and an ordinary pull lands on whole units",
    run: () => {
      const limited = hung("revolute", [0], [{ minimum: 0, maximum: 30, rest: 0 }]);
      const joint = limited.joints![0]!;
      const handle = jointDragHandle(limited, joint, 0)!;
      equal(draggedMotion(joint, 0, joint.motion, handle.motionPerMm, 500, false)[0], 30, "stopped at the maximum");
      equal(draggedMotion(joint, 0, joint.motion, handle.motionPerMm, -500, false)[0], 0, "and at the minimum");
      equal(draggedMotion(joint, 0, joint.motion, handle.motionPerMm, 10, false)[0], 6, "a whole degree without Shift");
    }
  },
  {
    name: "joint points: a face preset is the middle of that face of what is drawn, moved by the offset",
    run: () => {
      const door = box("door", [500, 40, 0], [200, 20, 100]);
      equal(jointPointOf(door, "centre", [0, 0, 0]).join(), "0,0,0", "the centre, in the part's own frame");
      equal(jointPointOf(door, "-x", [0, 0, 0]).join(), "-100,0,0", "the hinge edge");
      equal(jointPointOf(door, "+z", [5, 0, -2]).join(), "5,0,48", "a face with an offset");
      const bounds = componentLocalBounds({ ...door, rotationDeg: [0, 0, 90] })!;
      equal(`${bounds.min.join()} ${bounds.max.join()}`, "-100,-10,-50 100,10,50", "bounds are in the part's frame whatever its placement");
    }
  },
  {
    name: "check marks: the clash point and the clearance line are drawn over the scene only while the result is current",
    run: () => {
      const assembly: AssemblyIntent = {
        ...createWorkbenchProject("project:test-marks").assembly,
        explodeMm: 0,
        mates: [],
        components: [box("a", [0, 0, 0], [20, 20, 20]), box("b", [15, 0, 0], [20, 20, 20]), box("c", [100, 0, 0], [20, 20, 20])]
      };
      const scene = buildAssemblyPreview(assembly);
      const clash = { report: findAssemblyClashes(assembly), revision: 4, elapsedMs: 1 };
      const clearance = { measurement: assemblyClearance(assembly, "component:a", "component:c")!, revision: 4 };
      const marked = withAssemblyCheckMarks(scene, clash, clearance, 4);
      const added = marked.primitives.slice(scene.primitives.length);
      equal(added.map((primitive) => primitive.id).join(), "check:clash-0,check:gap,check:gap-first,check:gap-second", "one cross for the clash, the gap line and its ends");
      assert(added.every((primitive) => !primitive.selectable), "none of them can be picked");
      assert(added.every((primitive) => primitive.kind === "line" && primitive.onTop === true), "each is drawn over the parts that would otherwise hide it");
      const gap = added[1]!;
      assert(gap.kind === "line" && gap.pointsMm[0] === 10 && gap.pointsMm[3] === 90, "the line crosses the 80 mm gap from face to face");
      equal(withAssemblyCheckMarks(scene, clash, clearance, 5), scene, "a result from before the last edit is not drawn");
    }
  },
  {
    name: "clash: an exploded view is measured where the design puts the parts",
    run: () => {
      const assembly: AssemblyIntent = {
        ...createWorkbenchProject("project:test-exploded").assembly,
        explodeMm: 300,
        mates: [],
        components: [box("a", [0, 0, 0], [20, 20, 20]), { ...box("b", [15, 0, 0], [20, 20, 20]), explosionDirection: [1, 0, 0] }]
      };
      equal(findAssemblyClashes(assembly).interferingCount, 1, "exploding the view does not make the clash go away");
    }
  }
];
