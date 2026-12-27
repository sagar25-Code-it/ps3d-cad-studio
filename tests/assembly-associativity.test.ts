import {
  applyWorkbenchOperation,
  assemblyLinkReport,
  bodySignature,
  componentFromBody,
  componentLinkState,
  createWorkbenchProject,
  linkableBodies,
  linkedComponent,
  templatePlateBody,
  rebuiltComponent,
  validateWorkbenchProject,
  type ComponentInstance,
  type GeneralSolidBody,
  type Vec3,
  type WorkbenchProject
} from "../packages/workbench-core/src/index.js";
import { assert, equal, near, type TestCase } from "./test-kit.js";

/** A box body in part space, the shape a real extrude produces: 8 corners, 12 triangles, axis-aligned. */
function boxBody(id: string, name: string, sizeMm: Vec3, centreMm: Vec3 = [0, 0, 0]): GeneralSolidBody {
  const half: Vec3 = [sizeMm[0] / 2, sizeMm[1] / 2, sizeMm[2] / 2];
  const positionsMm: number[] = [];
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) positionsMm.push(centreMm[0] + sx * half[0], centreMm[1] + sy * half[1], centreMm[2] + sz * half[2]);
    }
  }
  const indices = [
    0, 1, 3, 0, 3, 2, 4, 7, 5, 4, 6, 7,
    0, 5, 1, 0, 4, 5, 2, 3, 7, 2, 7, 6,
    0, 2, 6, 0, 6, 4, 1, 7, 3, 1, 5, 7
  ];
  return { id: `body:${id}`, name, visible: true, color: "#9aa5ad", positionsMm, indices };
}

function must(result: ReturnType<typeof applyWorkbenchOperation>): WorkbenchProject {
  if (!result.ok) throw new Error(result.diagnostics[0]?.message ?? "the operation failed");
  return result.value.project;
}

function failureOf(result: ReturnType<typeof applyWorkbenchOperation>): string {
  if (result.ok) throw new Error("the operation was expected to fail but it succeeded");
  return result.diagnostics.map((diagnostic) => diagnostic.message).join(" ");
}

/** Builds a part with one body and an assembly component linked to it, the way the Part workspace inserts one. */
function projectWithLinkedComponent(sizeMm: Vec3): { readonly project: WorkbenchProject; readonly componentId: string } {
  const seeded = createWorkbenchProject("project:test-associativity");
  const body = boxBody("bracket", "Bracket", sizeMm);
  const withBody = must(applyWorkbenchOperation(seeded, {
    kind: "add-general-body",
    operationId: "operation:add-body",
    expectedRevision: seeded.revision,
    body
  }));
  const component: ComponentInstance = {
    id: "component:bracket",
    name: "Bracket",
    shape: "mesh",
    grounded: false,
    visible: true,
    color: "#9aa5ad",
    translationMm: [0, 0, 0],
    rotationDeg: [0, 0, 0],
    sizeMm,
    explosionDirection: [0, 0, 1],
    mesh: { positionsMm: [...body.positionsMm], indices: [...body.indices] },
    partLink: { bodyId: body.id, localOriginMm: [0, 0, 0], sourceSignature: bodySignature(body), rebuiltAtRevision: withBody.revision }
  };
  const withComponent = must(applyWorkbenchOperation(withBody, {
    kind: "add-assembly-component",
    operationId: "operation:add-component",
    expectedRevision: withBody.revision,
    component
  }));
  return { project: withComponent, componentId: component.id };
}

export const assemblyAssociativityTests: readonly TestCase[] = [
  {
    name: "editing the part body puts its component out of date, and the explicit rebuild brings it back in step with the new geometry",
    run: () => {
      const { project, componentId } = projectWithLinkedComponent([100, 60, 20]);
      equal(componentLinkState(project.assembly.components.find((component) => component.id === componentId)!, project.part.generalBodies ?? []), "up-to-date", "a freshly inserted component is in step with its body");

      // The part is edited the way a real modify does it: the body is replaced, keeping its ID.
      const taller = boxBody("bracket", "Bracket", [100, 60, 35]);
      const edited = must(applyWorkbenchOperation(project, {
        kind: "modify-general-body",
        operationId: "operation:thicken",
        expectedRevision: project.revision,
        targetBodyId: "body:bracket",
        modifier: "shell",
        label: "Shell",
        body: taller
      }));
      const stale = edited.assembly.components.find((component) => component.id === componentId)!;
      equal(componentLinkState(stale, edited.part.generalBodies ?? []), "out-of-date", "editing the part puts the component out of date");
      equal(stale.sizeMm[2], 20, "and the component still holds the old geometry until the user asks for the rebuild");
      const staleRow = assemblyLinkReport(edited.assembly.components, edited.part.generalBodies ?? []).find((row) => row.componentId === componentId)!;
      assert(staleRow.explanation.includes("Rebuild components"), staleRow.explanation);
      assert(staleRow.explanation.includes("position, grounding and mates are kept"), staleRow.explanation);

      const rebuilt = must(applyWorkbenchOperation(edited, {
        kind: "rebuild-assembly-components",
        operationId: "operation:rebuild",
        expectedRevision: edited.revision
      }));
      const fresh = rebuilt.assembly.components.find((component) => component.id === componentId)!;
      equal(componentLinkState(fresh, rebuilt.part.generalBodies ?? []), "up-to-date", "the rebuild brings it back in step");
      equal(fresh.sizeMm[2], 35, "and the component now carries the part's new thickness");
      equal(fresh.mesh?.positionsMm.length, taller.positionsMm.length, "with the part's own triangles");
      assert(validateWorkbenchProject(rebuilt).ok, "the rebuilt project still validates");
    }
  },
  {
    name: "a rebuild keeps everything the user set: position, rotation, colour, grounding, visibility, name and mates",
    run: () => {
      // Name, colour and rotation are set when the component goes in; the rest are changed the way the browser does.
      const { project: seeded } = projectWithLinkedComponent([80, 40, 10]);
      const componentId = "component:left-bracket";
      const inserted = must(applyWorkbenchOperation(seeded, {
        kind: "add-assembly-component",
        operationId: "operation:insert-left",
        expectedRevision: seeded.revision,
        component: {
          ...seeded.assembly.components.find((component) => component.id === "component:bracket")!,
          id: componentId,
          name: "Left bracket",
          color: "#c23b22",
          rotationDeg: [0, 0, 30]
        }
      }));
      const placedAt = must(applyWorkbenchOperation(inserted, {
        kind: "set-component-translation",
        operationId: "operation:place",
        expectedRevision: inserted.revision,
        componentId,
        translationMm: [310, -45, 12]
      }));
      const held = must(applyWorkbenchOperation(placedAt, {
        kind: "toggle-component-grounded",
        operationId: "operation:ground",
        expectedRevision: placedAt.revision,
        componentId
      }));
      const moved = must(applyWorkbenchOperation(held, {
        kind: "toggle-component-visibility",
        operationId: "operation:hide",
        expectedRevision: held.revision,
        componentId
      }));
      const mated = must(applyWorkbenchOperation(moved, {
        kind: "add-assembly-mate",
        operationId: "operation:mate",
        expectedRevision: moved.revision,
        mate: { id: "mate:bracket-axis", name: "bracket axis", kind: "aligned-axis", componentIds: ["component:base", componentId], axis: "z", status: "satisfied" }
      }));
      const edited = must(applyWorkbenchOperation(mated, {
        kind: "modify-general-body",
        operationId: "operation:hole",
        expectedRevision: mated.revision,
        targetBodyId: "body:bracket",
        modifier: "hole",
        label: "Hole",
        body: boxBody("bracket", "Bracket", [80, 40, 14])
      }));
      const rebuilt = must(applyWorkbenchOperation(edited, {
        kind: "rebuild-assembly-components",
        operationId: "operation:rebuild",
        expectedRevision: edited.revision,
        componentIds: [componentId]
      }));
      const component = rebuilt.assembly.components.find((candidate) => candidate.id === componentId)!;
      equal(component.name, "Left bracket", "the name the user gave is kept");
      equal(component.color, "#c23b22", "and the colour");
      equal(component.grounded, true, "and the grounding");
      equal(component.visible, false, "and whether it is shown");
      equal(component.translationMm.join(), "310,-45,12", "and where the user put it");
      equal(component.rotationDeg.join(), "0,0,30", "and how they turned it");
      equal(component.sizeMm[2], 14, "while the geometry itself has followed the part");
      equal(rebuilt.assembly.mates.length, mated.assembly.mates.length, "and the mates are untouched");
      assert(rebuilt.assembly.mates.some((mate) => mate.id === "mate:bracket-axis"), "including the one on the rebuilt component");
    }
  },
  {
    name: "a rebuild re-centres new geometry on the link's own origin, so a component inserted off the body's centre stays where it was put",
    run: () => {
      // A body sitting 500 mm along X in the part, inserted as a component centred on its own geometry: the link's
      // local origin is that centre, and a rebuild must re-centre the new triangles on the same point rather than
      // dropping the component back onto the part origin.
      const seeded = createWorkbenchProject("project:test-offset-link");
      const body = boxBody("post", "Post", [40, 40, 200], [500, 0, 100]);
      const withBody = must(applyWorkbenchOperation(seeded, {
        kind: "add-general-body",
        operationId: "operation:add-post",
        expectedRevision: seeded.revision,
        body
      }));
      const centre: Vec3 = [500, 0, 100];
      const component: ComponentInstance = {
        id: "component:post",
        name: "Post",
        shape: "mesh",
        grounded: false,
        visible: true,
        color: "#9aa5ad",
        translationMm: centre,
        rotationDeg: [0, 0, 0],
        sizeMm: [40, 40, 200],
        explosionDirection: [0, 0, 1],
        mesh: { positionsMm: body.positionsMm.map((value, index) => value - centre[index % 3]!), indices: [...body.indices] },
        partLink: { bodyId: body.id, localOriginMm: centre, sourceSignature: bodySignature(body), rebuiltAtRevision: withBody.revision }
      };
      const withComponent = must(applyWorkbenchOperation(withBody, {
        kind: "add-assembly-component",
        operationId: "operation:add-post-component",
        expectedRevision: withBody.revision,
        component
      }));
      equal(componentLinkState(component, withComponent.part.generalBodies ?? []), "up-to-date", "a component built from an off-centre body is in step with it");

      const edited = must(applyWorkbenchOperation(withComponent, {
        kind: "modify-general-body",
        operationId: "operation:lengthen",
        expectedRevision: withComponent.revision,
        targetBodyId: "body:post",
        modifier: "surface-edit",
        label: "Surface edit",
        body: boxBody("post", "Post", [40, 40, 260], [500, 0, 100])
      }));
      const rebuilt = must(applyWorkbenchOperation(edited, {
        kind: "rebuild-assembly-components",
        operationId: "operation:rebuild",
        expectedRevision: edited.revision
      }));
      const after = rebuilt.assembly.components.find((candidate) => candidate.id === "component:post")!;
      equal(after.translationMm.join(), "500,0,100", "the component is still where the user put it");
      equal(after.sizeMm[2], 260, "and has the part's new length");
      const localZ = after.mesh!.positionsMm.filter((_value, index) => index % 3 === 2);
      near(Math.min(...localZ), -130, 1e-9, "its own triangles are centred on the link's origin, 130 mm below it");
      near(Math.max(...localZ), 130, 1e-9, "and 130 mm above it");
    }
  },
  {
    name: "a snapshot assembly saved before links existed still loads, still validates, and can be adopted into a link without its geometry changing",
    run: () => {
      const seeded = createWorkbenchProject("project:test-legacy-snapshot");
      const body = boxBody("plate", "Plate", [120, 80, 6]);
      const withBody = must(applyWorkbenchOperation(seeded, {
        kind: "add-general-body",
        operationId: "operation:add-plate",
        expectedRevision: seeded.revision,
        body
      }));
      // Exactly what an old file holds: a mesh component with no partLink key at all.
      const snapshot: ComponentInstance = {
        id: "component:legacy-plate",
        name: "Plate",
        shape: "mesh",
        grounded: false,
        visible: true,
        color: "#9aa5ad",
        translationMm: [0, 0, 0],
        rotationDeg: [0, 0, 0],
        sizeMm: [120, 80, 6],
        explosionDirection: [0, 0, 1],
        mesh: { positionsMm: [...body.positionsMm], indices: [...body.indices] }
      };
      assert(!Object.hasOwn(snapshot, "partLink"), "the old component has no part link key");
      const loaded = must(applyWorkbenchOperation(withBody, {
        kind: "add-assembly-component",
        operationId: "operation:load-legacy",
        expectedRevision: withBody.revision,
        component: snapshot
      }));
      assert(validateWorkbenchProject(loaded).ok, "an assembly of snapshots still validates");
      equal(componentLinkState(snapshot, loaded.part.generalBodies ?? []), "unlinked", "and the component reports unlinked rather than broken");
      const row = assemblyLinkReport(loaded.assembly.components, loaded.part.generalBodies ?? []).find((entry) => entry.componentId === snapshot.id)!;
      assert(row.explanation.includes("Adopt part link"), row.explanation);

      const adopted = must(applyWorkbenchOperation(loaded, {
        kind: "link-assembly-component",
        operationId: "operation:adopt",
        expectedRevision: loaded.revision,
        componentId: snapshot.id,
        bodyId: body.id
      }));
      const linked = adopted.assembly.components.find((component) => component.id === snapshot.id)!;
      equal(componentLinkState(linked, adopted.part.generalBodies ?? []), "up-to-date", "a snapshot that still matches its body adopts as up to date");
      equal(linked.mesh?.positionsMm.join(), snapshot.mesh?.positionsMm.join(), "and adopting changed not one triangle");

      const unlinked = must(applyWorkbenchOperation(adopted, {
        kind: "unlink-assembly-component",
        operationId: "operation:unlink",
        expectedRevision: adopted.revision,
        componentId: snapshot.id
      }));
      const bare = unlinked.assembly.components.find((component) => component.id === snapshot.id)!;
      assert(bare.partLink === undefined, "unlinking takes the link off again");
      equal(bare.mesh?.positionsMm.join(), snapshot.mesh?.positionsMm.join(), "and leaves the geometry exactly as it was");
    }
  },
  {
    name: "a snapshot that has fallen behind its body adopts as out of date rather than claiming to be in step",
    run: () => {
      const seeded = createWorkbenchProject("project:test-stale-snapshot");
      const withBody = must(applyWorkbenchOperation(seeded, {
        kind: "add-general-body",
        operationId: "operation:add-rib",
        expectedRevision: seeded.revision,
        body: boxBody("rib", "Rib", [200, 12, 60])
      }));
      // The snapshot was taken when the rib was 40 mm deep; the part has since been changed to 60.
      const old = boxBody("rib", "Rib", [200, 12, 40]);
      const stale: ComponentInstance = {
        id: "component:stale-rib",
        name: "Rib",
        shape: "mesh",
        grounded: false,
        visible: true,
        color: "#9aa5ad",
        translationMm: [0, 0, 0],
        rotationDeg: [0, 0, 0],
        sizeMm: [200, 12, 40],
        explosionDirection: [0, 0, 1],
        mesh: { positionsMm: [...old.positionsMm], indices: [...old.indices] }
      };
      const loaded = must(applyWorkbenchOperation(withBody, {
        kind: "add-assembly-component",
        operationId: "operation:load-stale",
        expectedRevision: withBody.revision,
        component: stale
      }));
      const adopted = must(applyWorkbenchOperation(loaded, {
        kind: "link-assembly-component",
        operationId: "operation:adopt-stale",
        expectedRevision: loaded.revision,
        componentId: stale.id,
        bodyId: "body:rib"
      }));
      const linked = adopted.assembly.components.find((component) => component.id === stale.id)!;
      equal(componentLinkState(linked, adopted.part.generalBodies ?? []), "out-of-date", "a snapshot that no longer matches its body says so");
      equal(linked.sizeMm[2], 40, "and still holds its own old geometry");
      const rebuilt = must(applyWorkbenchOperation(adopted, {
        kind: "rebuild-assembly-components",
        operationId: "operation:rebuild-stale",
        expectedRevision: adopted.revision
      }));
      equal(rebuilt.assembly.components.find((component) => component.id === stale.id)!.sizeMm[2], 60, "and one rebuild brings it to the part's 60 mm");
    }
  },
  {
    name: "a link whose body has been deleted reports missing, keeps its geometry, and says what to do about it",
    run: () => {
      const { project, componentId } = projectWithLinkedComponent([50, 50, 50]);
      const deleted = must(applyWorkbenchOperation(project, {
        kind: "delete-general-body",
        operationId: "operation:delete-body",
        expectedRevision: project.revision,
        bodyId: "body:bracket"
      }));
      const orphan = deleted.assembly.components.find((component) => component.id === componentId)!;
      equal(componentLinkState(orphan, deleted.part.generalBodies ?? []), "missing", "the component reports missing once its body is gone");
      equal(orphan.mesh?.indices.length, 36, "but keeps every triangle it had");
      assert(validateWorkbenchProject(deleted).ok, "and the project is still valid");
      const row = assemblyLinkReport(deleted.assembly.components, deleted.part.generalBodies ?? []).find((entry) => entry.componentId === componentId)!;
      assert(row.explanation.includes("no longer in the part"), row.explanation);
      assert(row.explanation.includes("unlink it, or restore the body"), row.explanation);
      assert(failureOf(applyWorkbenchOperation(deleted, {
        kind: "rebuild-assembly-components",
        operationId: "operation:rebuild-missing",
        expectedRevision: deleted.revision
      })).includes("no longer in the part"), "and a rebuild says plainly that there is nothing to rebuild from");
    }
  },
  {
    name: "a primitive component cannot pretend to be linked, and the refusal says what to do instead",
    run: () => {
      const seeded = createWorkbenchProject("project:test-primitive-link");
      const body = boxBody("blank", "Blank", [10, 10, 10]);
      const primitive: ComponentInstance = {
        id: "component:spacer-block",
        name: "Spacer block",
        shape: "box",
        grounded: false,
        visible: true,
        color: "#9aa5ad",
        translationMm: [0, 0, 0],
        rotationDeg: [0, 0, 0],
        sizeMm: [10, 10, 10],
        explosionDirection: [0, 0, 1]
      };
      const refusal = linkedComponent(primitive, body, seeded.revision);
      assert(!refusal.ok, "a box primitive cannot be linked to a part body");
      assert(refusal.message.includes("sized in the assembly"), refusal.message);
      assert(refusal.message.includes("Insert the body again from the Part workspace"), refusal.message);
      const rebuild = rebuiltComponent(primitive, body, seeded.revision);
      assert(!rebuild.ok, "and it cannot be rebuilt either");
      assert(rebuild.message.includes("has no part link"), rebuild.message);
    }
  },
  {
    name: "rebuilding when nothing has changed says so instead of pretending to have done work",
    run: () => {
      const { project } = projectWithLinkedComponent([25, 25, 25]);
      const result = applyWorkbenchOperation(project, {
        kind: "rebuild-assembly-components",
        operationId: "operation:rebuild-clean",
        expectedRevision: project.revision
      });
      assert(result.ok, "the rebuild succeeds");
      assert(result.value.summary.includes("already in step"), result.value.summary);
      const nothing = failureOf(applyWorkbenchOperation(createWorkbenchProject("project:test-nothing-linked"), {
        kind: "rebuild-assembly-components",
        operationId: "operation:rebuild-nothing",
        expectedRevision: createWorkbenchProject("project:test-nothing-linked").revision
      }));
      assert(nothing.includes("No assembly component is linked"), nothing);
    }
  },
  {
    name: "a snapshot the user has since moved adopts against where its body really is, so a rebuild does not throw it across the assembly",
    run: () => {
      const seeded = createWorkbenchProject("project:test-moved-snapshot");
      // The body sits well away from the part origin, and the snapshot was centred on it and then dragged somewhere else.
      const body = boxBody("rib", "Rib", [40, 10, 60], [200, -50, 30]);
      const withBody = must(applyWorkbenchOperation(seeded, { kind: "add-general-body", operationId: "operation:add-rib", expectedRevision: seeded.revision, body }));
      const inserted = componentFromBody(body, { id: "component:rib", name: "Rib", color: "#9aa5ad", revision: withBody.revision });
      const { partLink: _link, ...old } = inserted;
      const snapshot: ComponentInstance = { ...old, translationMm: [-900, 400, 5] };
      const loaded = must(applyWorkbenchOperation(withBody, { kind: "add-assembly-component", operationId: "operation:load-moved", expectedRevision: withBody.revision, component: snapshot }));
      const adopted = must(applyWorkbenchOperation(loaded, { kind: "link-assembly-component", operationId: "operation:adopt-moved", expectedRevision: loaded.revision, componentId: snapshot.id, bodyId: body.id }));
      const linked = adopted.assembly.components.find((component) => component.id === snapshot.id)!;
      equal(componentLinkState(linked, linkableBodies(adopted.part)), "up-to-date", "it matches its body wherever it has been moved to");
      equal(linked.partLink!.localOriginMm.join(), "200,-50,30", "because the link remembers the body-space point, not the assembly position");
      equal(linked.translationMm.join(), "-900,400,5", "and it stayed where the user put it");

      // The same with a body that has since grown: the two unchanged sides still say where the snapshot came from.
      const taller = boxBody("rib", "Rib", [40, 10, 90], [200, -50, 45]);
      const stale = linkedComponent(snapshot, taller, 9);
      assert(stale.ok, "adopting a stale snapshot works");
      equal(componentLinkState(stale.component, [taller]), "out-of-date", "it reports out of date");
      equal(stale.component.partLink!.localOriginMm.join(), "200,-50,30", "with its origin still on the point it was taken at");
      const rebuilt = rebuiltComponent(stale.component, taller, 10);
      assert(rebuilt.ok, "and rebuilds");
      const zs = rebuilt.component.mesh!.positionsMm.filter((_, index) => index % 3 === 2);
      near(Math.min(...zs), -30, 1e-9, "the bottom did not move");
      near(Math.max(...zs), 60, 1e-9, "and the top is 30 mm higher");
    }
  },
  {
    name: "the template plate goes into the assembly with its bore and follows its width, thickness and bore",
    run: () => {
      const project = createWorkbenchProject("project:test-plate-link");
      const plate = templatePlateBody(project.part)!;
      assert(plate !== undefined, "the seeded design has a template plate");
      // Closed and consistently wound: every directed edge is used once and its reverse once.
      const edges = new Map<string, number>();
      for (let index = 0; index < plate.indices.length; index += 3) {
        for (let corner = 0; corner < 3; corner += 1) {
          const from = plate.indices[index + corner]!;
          const to = plate.indices[index + (corner + 1) % 3]!;
          edges.set(`${from}>${to}`, (edges.get(`${from}>${to}`) ?? 0) + 1);
        }
      }
      assert([...edges].every(([key, count]) => count === 1 && edges.get(key.split(">").reverse().join(">")) === 1), "the plate body is a closed solid");
      let volume = 0;
      for (let index = 0; index < plate.indices.length; index += 3) {
        const [a, b, c] = [0, 1, 2].map((corner) => plate.positionsMm.slice(plate.indices[index + corner]! * 3, plate.indices[index + corner]! * 3 + 3));
        volume += (a![0]! * (b![1]! * c![2]! - b![2]! * c![1]!) - a![1]! * (b![0]! * c![2]! - b![2]! * c![0]!) + a![2]! * (b![0]! * c![1]! - b![1]! * c![0]!)) / 6;
      }
      const { widthMm, heightMm, thicknessMm, holeDiameterMm } = project.part;
      const boreArea = 0.5 * 64 * (holeDiameterMm / 2) ** 2 * Math.sin(2 * Math.PI / 64);
      // The corner angles split four of the 64 bore segments, which changes the bore polygon by far less than this.
      near(volume, (widthMm * heightMm - boreArea) * thicknessMm, volume * 1e-3, "outward-facing, with the bore taken out");

      const component = componentFromBody(plate, { id: "component:plate-link", name: "Plate", color: "#4fc7dd", revision: project.revision });
      const inserted = must(applyWorkbenchOperation(project, { kind: "add-assembly-component", operationId: "operation:insert-plate", expectedRevision: project.revision, component }));
      const stateNow = (current: WorkbenchProject) => componentLinkState(current.assembly.components.find((entry) => entry.id === component.id)!, linkableBodies(current.part));
      equal(stateNow(inserted), "up-to-date", "a fresh insert is in step");
      const thicker = must(applyWorkbenchOperation(inserted, { kind: "set-part-parameter", operationId: "operation:thicker", expectedRevision: inserted.revision, parameter: "thicknessMm", value: thicknessMm + 4 }));
      equal(stateNow(thicker), "out-of-date", "a thickness change is noticed");
      const rebuilt = must(applyWorkbenchOperation(thicker, { kind: "rebuild-assembly-components", operationId: "operation:rebuild-plate", expectedRevision: thicker.revision }));
      equal(stateNow(rebuilt), "up-to-date", "and a rebuild catches up");
      const after = rebuilt.assembly.components.find((entry) => entry.id === component.id)!;
      equal(after.sizeMm[2], thicknessMm + 4, "with the new thickness");
      equal(after.translationMm.join(), component.translationMm.join(), "and the component where it was");
      assert(validateWorkbenchProject(JSON.parse(JSON.stringify(rebuilt))).ok, "the result saves and loads");

      const blank = { ...project.part, templateVisible: false };
      equal(templatePlateBody(blank), undefined, "a design without the plate offers none to follow");
    }
  },
  {
    name: "a plate snapshot made before links existed can be adopted as the Part plate without moving a point of it",
    run: () => {
      const project = createWorkbenchProject("project:test-plate-adopt");
      const { widthMm, heightMm, thicknessMm } = project.part;
      // Exactly what "Insert current part into assembly" used to make.
      const snapshot: ComponentInstance = {
        id: "component:part-snapshot-old", name: `${project.part.name} · part R1`, shape: "plate", grounded: false, visible: true, color: "#4fc7dd",
        translationMm: [300, 0, thicknessMm / 2], rotationDeg: [0, 0, 90], sizeMm: [widthMm, heightMm, thicknessMm], explosionDirection: [0, 0, 1]
      };
      const loaded = must(applyWorkbenchOperation(project, { kind: "add-assembly-component", operationId: "operation:load-plate", expectedRevision: project.revision, component: snapshot }));
      const adopted = must(applyWorkbenchOperation(loaded, { kind: "link-assembly-component", operationId: "operation:adopt-plate", expectedRevision: loaded.revision, componentId: snapshot.id, bodyId: "part:mounting-plate" }));
      const linked = adopted.assembly.components.find((component) => component.id === snapshot.id)!;
      equal(linked.translationMm.join(), snapshot.translationMm.join(), "placement kept");
      equal(linked.rotationDeg.join(), snapshot.rotationDeg.join(), "orientation kept");
      const extent = (axis: number) => Math.max(...linked.mesh!.positionsMm.filter((_, index) => index % 3 === axis)) - Math.min(...linked.mesh!.positionsMm.filter((_, index) => index % 3 === axis));
      equal([0, 1, 2].map(extent).join(), snapshot.sizeMm.join(), "and the same box, size for size");
      equal(componentLinkState(linked, linkableBodies(adopted.part)), "out-of-date", "it lacks the bore, and says so instead of claiming to be in step");
      const rebuilt = must(applyWorkbenchOperation(adopted, { kind: "rebuild-assembly-components", operationId: "operation:rebuild-adopted", expectedRevision: adopted.revision }));
      assert(rebuilt.assembly.components.find((component) => component.id === snapshot.id)!.mesh!.indices.length > linked.mesh!.indices.length, "the rebuild brings the bore in");
    }
  }
];
