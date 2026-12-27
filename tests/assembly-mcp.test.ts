import { createWorkbenchProject, type ComponentInstance, type Vec3, type WorkbenchProject } from "../packages/workbench-core/src/index.js";
import { handleWorkbenchMcpTool } from "../packages/workbench-mcp/src/index.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

function box(id: string, translationMm: Vec3, grounded = false): ComponentInstance {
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

function assemblyProject(): WorkbenchProject {
  const project = createWorkbenchProject("project:test-mcp-assembly");
  return { ...project, assembly: { ...project.assembly, explodeMm: 0, mates: [], components: [box("frame", [0, 0, 0], true), box("door", [15, 0, 0]), box("stop", [100, 0, 0])] } };
}

export const assemblyMcpTests: readonly TestCase[] = [
  {
    name: "MCP inspection lists the assembly's link states and freedom, and runs the clash and clearance only when asked",
    run: async () => {
      const project = assemblyProject();
      const plain = await handleWorkbenchMcpTool("ps3d_inspect_project", { project });
      assert(plain.isError !== true, "the project is accepted");
      const state = plain.structuredContent["assemblyState"] as { readonly components: readonly { readonly name: string; readonly partLink: string; readonly freedom?: { readonly state: string } }[] };
      equal(state.components.map((component) => `${component.name}:${component.partLink}:${component.freedom?.state}`).join(" "), "frame:unlinked:grounded door:unlinked:free stop:unlinked:free", "each component with its link and freedom");
      equal(plain.structuredContent["assemblyChecks"], undefined, "no measurement is made unasked");

      const checked = await handleWorkbenchMcpTool("ps3d_inspect_project", { project, assemblyCheck: { clash: true, clearanceBetween: ["component:frame", "component:stop"] } });
      const checks = checked.structuredContent["assemblyChecks"] as { readonly clash: { readonly interferingCount: number; readonly pairs: readonly { readonly penetrationMm: number }[] }; readonly clearance: { readonly distanceMm: number } };
      equal(checks.clash.interferingCount, 1, "the door overlaps the frame");
      near(checks.clash.pairs[0]!.penetrationMm, 5, 1e-6, "by 5 mm");
      near(checks.clearance.distanceMm, 80, 1e-6, "and the stop is 80 mm from the frame");
    }
  },
  {
    name: "MCP inspection refuses a check it does not understand and says when a pair cannot be measured",
    run: async () => {
      const project = assemblyProject();
      for (const assemblyCheck of [{ clashes: true }, { clearanceBetween: ["component:frame"] }, { clearanceBetween: ["component:frame", "component:frame"] }, "all"]) {
        const refused = await handleWorkbenchMcpTool("ps3d_inspect_project", { project, assemblyCheck });
        equal(refused.isError, true, `refused: ${JSON.stringify(assemblyCheck)}`);
      }
      const missing = await handleWorkbenchMcpTool("ps3d_inspect_project", { project, assemblyCheck: { clearanceBetween: ["component:frame", "component:nothing"] } });
      const checks = missing.structuredContent["assemblyChecks"] as { readonly clearance: { readonly error?: string } };
      assert(checks.clearance.error?.includes("visible components") === true, "an unknown ID is named as the problem");
    }
  }
];
