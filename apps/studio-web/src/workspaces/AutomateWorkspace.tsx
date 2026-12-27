import { useEffect, useMemo, useRef, useState } from "react";
import type { EngineeringIntentPlan, WorkbenchOperation, WorkbenchProject, WorkspaceId } from "../../../../packages/workbench-core/src/index.js";
import { WORKBENCH_MCP_TOOLS, handleWorkbenchMcpTool, type Ps3dExperienceLevel, type WorkbenchMcpResult } from "../../../../packages/workbench-mcp/src/index.js";
import { CapabilityBadge } from "../ui/CapabilityBadge.js";
import { buildHostRecipes, readRemoteProbe, remoteMcpUrl, type RemoteProbeReading } from "../mcp-recipes.js";
import { scrollMotion } from "../motion.js";

interface AutomateWorkspaceProps {
  readonly project: WorkbenchProject;
  readonly selectedId: string | null;
  /** Bumped by the ribbon's Remote MCP button: switch to the guided view and bring the remote-host recipes into view. */
  readonly remoteRevealRequest: number;
  readonly onSelect: (id: string | null) => void;
  readonly onApplyProject: (project: WorkbenchProject, message: string) => void;
  readonly onReviewElectromechanical: () => void;
  readonly onMessage: (message: string) => void;
}

interface PendingPreview {
  readonly operation: WorkbenchOperation;
  readonly receipt: string;
  readonly projectRevision: number;
}

type ConnectionStatus = "setup" | "testing" | "verified" | "error";
type DemoIntent = "part-edge" | "surface-crown" | "drawing-tolerance" | "vehicle-state";

const SERVER_PATH = "apps/mcp-server/dist/apps/mcp-server/src/server.js";
const GENERIC_STDIO_CONFIG = JSON.stringify({
  name: "ps3d",
  transport: "stdio",
  prerequisite: { runOnce: ["pnpm", "mcp:build"] },
  command: "node",
  arguments: [SERVER_PATH],
  workingDirectory: "<path-to-ps3d-repository>"
}, null, 2);
const COMMON_HOST_ADAPTER = JSON.stringify({
  mcpServers: {
    ps3d: {
      command: "node",
      args: [SERVER_PATH],
      cwd: "<path-to-ps3d-repository>"
    }
  }
}, null, 2);
const STARTER_PROMPT = `Use the connected PS3D MCP server.
1. Call ps3d_guide first, read the complete result, and retain its manifestSha256 as guideAcknowledgement with understood:true.
2. Call ps3d_agent_handshake with my exact request and experience level. Resolve every correction or clarification before continuing.
3. Inspect the complete project I provide and call ps3d_design_health to review dependencies, detached links, and engineering findings.
4. For a new part, assembly, product, or drawing, call ps3d_plan_engineering_intent and resolve every blocking standard, dimension, quantity, evidence, or interface question. The user does not paste a master prompt.
5. Use ps3d_find_commands to choose exact bounded recipes and stable IDs for one approved dependency package.
6. Preview every change and show the exact candidate project, changed IDs, warnings, base/candidate references, and receipt.
7. Wait for my approval before apply.
Treat every diagnostic as feedback to correct and revalidate. Never invent a command, selection, mate, sketch relation, geometry result, approval, live-browser mutation, or file write.`;
const PYTHON_EXAMPLE = `from pathlib import Path
from ps3d_client import Ps3dClient

# Build once in an approved environment: pnpm mcp:build
with Ps3dClient(
    ["node", "apps/mcp-server/dist/apps/mcp-server/src/server.js"],
    cwd=Path("<path-to-ps3d-repository>"),
    protocol="auto",
) as client:
    print(client.protocol_info())
    guide = client.guide()
    guide_acknowledgement = {
        "manifestSha256": guide["manifestSha256"],
        "understood": True,
    }
    coordination = client.agent_handshake(
        "change motorcycle wheelbase", "engineer",
        workspace="vehicle", client_name="my-ai-host",
    )
    intent_plan = client.plan_engineering_intent(
        "Create a 100 x 50 x 3 mm RHS tube 1200 mm long with two diameter 12 mm holes 50 mm from each end.",
        workspace="part", target_cad=["ps3d"],
    )
    matches = client.find_commands("change motorcycle wheelbase", workspace="vehicle")
    print(guide["workflow"])
    print(intent_plan["partDefinitions"])
    print(matches["matches"])

    # project_mapping is a complete caller-owned project value.
    # summary = client.inspect(project_mapping)
    # health = client.design_health(project_mapping)
    # preview = client.preview(project_mapping, operation_mapping, guide_acknowledgement)
    # Show preview["candidateProject"], references, warnings, and receipt.
    # After exact user approval only:
    # returned = client.apply(
    #     project_mapping, operation_mapping, preview["receipt"], confirmed=True,
    #     guide_acknowledgement=guide_acknowledgement
    # )`;

const FRIENDLY_TOOL_LABELS: Readonly<Record<string, string>> = {
  ps3d_guide: "See what AI can do",
  ps3d_agent_handshake: "Activate collaboration agent",
  ps3d_plan_engineering_intent: "Plan any part or assembly",
  ps3d_find_commands: "Find the right CAD command",
  ps3d_capabilities: "Check qualified capabilities",
  ps3d_inspect_project: "Understand current project",
  ps3d_design_health: "Review all-workspace design health",
  ps3d_analyze_vehicle: "Analyze vehicle study",
  ps3d_electromechanical_catalog: "Inspect panel component envelopes",
  ps3d_preview_electromechanical: "Preview circuit → mounted 3D",
  ps3d_preview_operation: "Preview an exact CAD change",
  ps3d_apply_preview: "Apply an approved preview"
};
const WORKSPACES: readonly WorkspaceId[] = ["sketch", "part", "assembly", "surface", "drawing", "electrical", "vehicle", "automate"];

export function AutomateWorkspace(props: AutomateWorkspaceProps): React.JSX.Element {
  const pythonSelected = props.selectedId === "automation:python-sdk";
  const selectedName = props.selectedId?.startsWith("mcp-tool:") === true ? props.selectedId.slice("mcp-tool:".length) : "ps3d_guide";
  const selected = WORKBENCH_MCP_TOOLS.find((tool) => tool.name === selectedName) ?? WORKBENCH_MCP_TOOLS[0]!;
  const [view, setView] = useState<"guided" | "advanced">("guided");
  const [result, setResult] = useState<WorkbenchMcpResult>();
  const [pending, setPending] = useState<PendingPreview>();
  const [busy, setBusy] = useState(false);
  const [copiedLabel, setCopiedLabel] = useState<string>();
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("setup");
  const [goal, setGoal] = useState("Create a 100 x 50 x 3 mm RHS tube 1200 mm long with two diameter 12 mm holes 50 mm from each end.");
  const [goalWorkspace, setGoalWorkspace] = useState<WorkspaceId | "all">("all");
  const [experienceLevel, setExperienceLevel] = useState<Ps3dExperienceLevel>("engineer");
  const [demoIntent, setDemoIntent] = useState<DemoIntent>("surface-crown");
  const [guideAcknowledgement, setGuideAcknowledgement] = useState<Readonly<Record<string, unknown>>>();
  const [remoteProbe, setRemoteProbe] = useState<RemoteProbeReading>();
  const [remoteProbing, setRemoteProbing] = useState(false);
  const remoteSectionRef = useRef<HTMLElement | null>(null);
  const hostRecipes = useMemo(() => buildHostRecipes(location.origin), []);
  const testRemoteEndpoint = async (): Promise<void> => {
    setRemoteProbing(true);
    try {
      const asJson = async (path: string): Promise<Record<string, unknown> | undefined> => {
        try {
          const response = await fetch(path, { headers: { accept: "application/json" } });
          if (!response.ok) return undefined;
          const parsed: unknown = await response.json();
          return typeof parsed === "object" && parsed !== null ? parsed as Record<string, unknown> : undefined;
        } catch { return undefined; }
      };
      const health = await asJson("/api/health");
      const metadata = await asJson("/.well-known/oauth-protected-resource");
      setRemoteProbe(readRemoteProbe(health, metadata));
    } finally { setRemoteProbing(false); }
  };

  // The ribbon's Remote MCP button lands here: guided view, remote recipes in view.
  useEffect(() => {
    if (props.remoteRevealRequest === 0) return;
    setView("guided");
    const frame = window.requestAnimationFrame(() => remoteSectionRef.current?.scrollIntoView({ behavior: scrollMotion(), block: "start" }));
    return () => window.cancelAnimationFrame(frame);
  }, [props.remoteRevealRequest]);
  const demoOperation = useMemo(() => createDemoOperation(props.project, demoIntent), [demoIntent, props.project]);
  const agentIntent = result?.structuredContent["intent"] !== null && typeof result?.structuredContent["intent"] === "object" ? result.structuredContent["intent"] as Readonly<Record<string, unknown>> : undefined;
  const matches = Array.isArray(result?.structuredContent["matches"])
    ? result.structuredContent["matches"] as readonly Readonly<Record<string, unknown>>[]
    : Array.isArray(agentIntent?.["matches"]) ? agentIntent["matches"] as readonly Readonly<Record<string, unknown>>[] : [];
  const agentFeedback = Array.isArray(result?.structuredContent["feedback"]) ? result.structuredContent["feedback"] as readonly Readonly<Record<string, unknown>>[] : [];
  const engineeringPlan = result?.structuredContent["schema"] === "ps3d-engineering-intent-plan/1"
    ? result.structuredContent as unknown as EngineeringIntentPlan
    : undefined;

  useEffect(() => {
    if (selected.name !== "ps3d_preview_operation" && selected.name !== "ps3d_apply_preview") setPending(undefined);
  }, [selected.name]);
  useEffect(() => {
    if (pending !== undefined && pending.projectRevision !== props.project.revision) setPending(undefined);
  }, [pending, props.project.revision]);
  useEffect(() => {
    setPending(undefined);
  }, [demoIntent]);

  const publishResult = (next: WorkbenchMcpResult): void => {
    setResult(next);
    setConnectionStatus(next.isError === true ? "error" : "verified");
    props.onMessage(next.content[0]?.text ?? "PS3D returned a structured result.");
  };

  const run = async (): Promise<void> => {
    setBusy(true);
    setConnectionStatus("testing");
    try {
      let next: WorkbenchMcpResult;
      if (selected.name === "ps3d_guide" || selected.name === "ps3d_capabilities" || selected.name === "ps3d_electromechanical_catalog") {
        next = await handleWorkbenchMcpTool(selected.name, {});
        if (selected.name === "ps3d_guide") rememberGuide(next);
      } else if (selected.name === "ps3d_agent_handshake") {
        next = await handleWorkbenchMcpTool(selected.name, { request: goal, experienceLevel, ...(goalWorkspace === "all" ? {} : { workspace: goalWorkspace }), clientName: "PS3D browser workbench", projectRevision: props.project.revision });
      } else if (selected.name === "ps3d_plan_engineering_intent") {
        next = await handleWorkbenchMcpTool(selected.name, { request: goal, unit: "mm", experienceLevel, ...(goalWorkspace === "all" ? {} : { workspace: goalWorkspace }), projectRevision: props.project.revision, targetCad: ["ps3d"] });
      } else if (selected.name === "ps3d_find_commands") {
        next = await handleWorkbenchMcpTool(selected.name, { query: goal, ...(goalWorkspace === "all" ? {} : { workspace: goalWorkspace }), limit: 6 });
      } else if (selected.name === "ps3d_inspect_project" || selected.name === "ps3d_design_health" || selected.name === "ps3d_analyze_vehicle") {
        next = await handleWorkbenchMcpTool(selected.name, { project: props.project });
      } else if (selected.name === "ps3d_preview_electromechanical") {
        setPending(undefined);
        next = guideAcknowledgement === undefined
          ? localError("INSTRUCTION_ACKNOWLEDGEMENT_REQUIRED", "Run See what AI can do and read the current PS3D guide before previewing a change.")
          : await handleWorkbenchMcpTool(selected.name, { project: props.project, guideAcknowledgement });
      } else if (selected.name === "ps3d_preview_operation") {
        next = guideAcknowledgement === undefined
          ? localError("INSTRUCTION_ACKNOWLEDGEMENT_REQUIRED", "Run See what AI can do and read the current PS3D guide before previewing a change.")
          : await handleWorkbenchMcpTool(selected.name, { project: props.project, operation: demoOperation, guideAcknowledgement });
        const receipt = next.structuredContent["receipt"];
        if (typeof receipt === "string") setPending({ operation: demoOperation, receipt, projectRevision: props.project.revision });
      } else if (pending === undefined) {
        next = localError("PREVIEW_REQUIRED", "Run Preview an exact CAD change first for this project revision.");
      } else {
        next = guideAcknowledgement === undefined
          ? localError("INSTRUCTION_ACKNOWLEDGEMENT_REQUIRED", "Read the current PS3D guide again before applying this preview.")
          : await handleWorkbenchMcpTool(selected.name, { project: props.project, operation: pending.operation, receipt: pending.receipt, confirmed: true, guideAcknowledgement });
        const applied = next.structuredContent["project"];
        if (next.isError !== true && applied !== null && typeof applied === "object") {
          props.onApplyProject(applied as WorkbenchProject, "Applied the locally confirmed preview as one returned project revision.");
          setPending(undefined);
        }
      }
      publishResult(next);
    } catch (error) {
      publishResult(localError("HANDLER_FAILED", error instanceof Error ? error.message : "The built-in handler failed unexpectedly."));
    } finally {
      setBusy(false);
    }
  };

  const runSearch = async (): Promise<void> => {
    props.onSelect("mcp-tool:ps3d_find_commands");
    setConnectionStatus("testing");
    try {
      const next = await handleWorkbenchMcpTool("ps3d_find_commands", { query: goal, ...(goalWorkspace === "all" ? {} : { workspace: goalWorkspace }), limit: 6 });
      publishResult(next);
    } catch (error) {
      publishResult(localError("HANDLER_FAILED", error instanceof Error ? error.message : "The built-in handler failed unexpectedly."));
    }
  };

  const runEngineeringPlan = async (): Promise<void> => {
    props.onSelect("mcp-tool:ps3d_plan_engineering_intent");
    setConnectionStatus("testing");
    try {
      const next = await handleWorkbenchMcpTool("ps3d_plan_engineering_intent", { request: goal, unit: "mm", ...(goalWorkspace === "all" ? {} : { workspace: goalWorkspace }), experienceLevel, projectRevision: props.project.revision, targetCad: ["ps3d"] });
      publishResult(next);
    } catch (error) {
      publishResult(localError("HANDLER_FAILED", error instanceof Error ? error.message : "The built-in handler failed unexpectedly."));
    }
  };

  const runAgentHandshake = async (): Promise<void> => {
    props.onSelect("mcp-tool:ps3d_agent_handshake");
    setConnectionStatus("testing");
    try {
      const next = await handleWorkbenchMcpTool("ps3d_agent_handshake", { request: goal, experienceLevel, ...(goalWorkspace === "all" ? {} : { workspace: goalWorkspace }), clientName: "PS3D browser workbench", projectRevision: props.project.revision });
      publishResult(next);
    } catch (error) {
      publishResult(localError("HANDLER_FAILED", error instanceof Error ? error.message : "The built-in handler failed unexpectedly."));
    }
  };

  const runGuide = async (): Promise<void> => {
    props.onSelect("mcp-tool:ps3d_guide");
    setConnectionStatus("testing");
    try {
      const next = await handleWorkbenchMcpTool("ps3d_guide", {});
      rememberGuide(next);
      publishResult(next);
    } catch (error) {
      publishResult(localError("HANDLER_FAILED", error instanceof Error ? error.message : "The built-in handler failed unexpectedly."));
    }
  };

  const rememberGuide = (guide: WorkbenchMcpResult): void => {
    const manifestSha256 = guide.structuredContent["manifestSha256"];
    if (typeof manifestSha256 === "string") setGuideAcknowledgement({ manifestSha256, understood: true });
  };

  const copyText = async (value: string, label: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedLabel(label);
      window.setTimeout(() => setCopiedLabel(undefined), 1600);
    } catch {
      props.onMessage("Clipboard unavailable — select the text and copy it manually.");
    }
  };

  return <>
    <section className="workspace-canvas automate-stage" aria-label="Model-neutral AI collaboration workbench">
      <div className="automation-hero">
        <div>
          <span className="automation-kicker">MODEL-NEUTRAL MCP + PYTHON</span>
          <h2>Explain the CAD goal.<br />Review the exact result.</h2>
          <p>Local MCP-capable hosts can use PS3D through one vendor-neutral tool surface. The browser project is never exposed automatically: supply a project copy, preview the change, confirm its exact revision, then review and open or import the returned copy.</p>
          <div className="automation-view-switch" aria-label="Automation view">
            <button className={view === "guided" ? "selected" : ""} aria-pressed={view === "guided"} onClick={() => setView("guided")}>Guided</button>
            <button className={view === "advanced" ? "selected" : ""} aria-pressed={view === "advanced"} onClick={() => setView("advanced")}>Advanced MCP</button>
          </div>
        </div>
        <div className="connection-orbit" aria-hidden="true"><span className="orbit-core">P3</span><i>MCP</i><i>Python</i><i>AI host</i></div>
      </div>

      <div className="ai-readiness-grid" aria-label="AI integration readiness">
        <div><span className="ready-dot" /><small>Protocol</small><strong>2026 + legacy</strong></div>
        <div><span className="ready-dot" /><small>PS3D agent</small><strong>{result?.structuredContent["schema"] === "ps3d-agent-handshake/1" ? "request coordinated" : "stateless ready"}</strong></div>
        <div><span className="ready-dot" /><small>Local transport</small><strong>stdio available</strong></div>
        <div><span className="deferred-dot" /><small>Live browser bridge</small><strong>not connected</strong></div>
      </div>

      <div className="automation-flow seven-step" aria-label="Guided AI collaboration flow">
        {["Connect", "Read guide", "Coordinate", "Understand", "Preview", "Confirm", "Apply / import"].map((label, index) => <div key={label}><span>{String(index + 1).padStart(2, "0")}</span><strong>{label}</strong><small>{["explicit local server", "current contract hash", "agent feedback + level", "project + health + recipe", "candidate + receipt", "exact revision approval", "returned project copy"][index]}</small></div>)}
      </div>

      {view === "guided" ? <>
        <section className="ai-command-center" aria-label="Engineering intent compiler">
          <header><div><span>ENGINEERING INTENT COMPILER</span><h3>Describe the part or assembly in ordinary language.</h3><p>PS3D builds reusable definitions, ordered features, standards questions, interfaces, subassemblies, and approval gates inside the tool. Planning never executes geometry.</p></div><button onClick={() => void runGuide()}>Read AI guide</button></header>
          <div className="ai-command-form">
            <label className="engineering-request"><span>Engineering request</span><textarea value={goal} maxLength={12_000} rows={5} onChange={(event) => setGoal(event.target.value)} placeholder="Describe the required part, assembly, interfaces, dimensions, standards, and evidence you already have." /><small>{goal.length.toLocaleString()} / 12,000 characters</small></label>
            <label><span>Workspace</span><select value={goalWorkspace} onChange={(event) => setGoalWorkspace(event.target.value as WorkspaceId | "all")}><option value="all">All workspaces</option>{WORKSPACES.map((workspace) => <option key={workspace} value={workspace}>{workspace}</option>)}</select></label>
            <label><span>Explanation level</span><select value={experienceLevel} onChange={(event) => setExperienceLevel(event.target.value as Ps3dExperienceLevel)}><option value="child">Child</option><option value="beginner">Beginner</option><option value="engineer">Engineer</option><option value="advanced">Advanced</option><option value="phd">PhD / research</option></select></label>
            <div className="ai-command-actions"><button className="primary" disabled={goal.trim().length < 2} onClick={() => void runEngineeringPlan()}>Build engineering plan</button><button disabled={goal.trim().length < 2 || goal.length > 500} title={goal.length > 500 ? "Coordination accepts up to 500 characters; the engineering planner accepts the complete request." : undefined} onClick={() => void runAgentHandshake()}>Coordinate</button><button disabled={goal.trim().length < 2 || goal.length > 160} title={goal.length > 160 ? "Command search accepts a short focused query after the engineering plan." : undefined} onClick={() => void runSearch()}>Find exact commands</button></div>
            {goal.length > 160 && <p className="ai-command-limit" role="status">{goal.length > 500 ? "Coordinate accepts up to 500 characters and Find exact commands up to 160; the engineering planner accepts the complete request. Shorten the request to enable those buttons." : "Find exact commands accepts a short focused query (up to 160 characters) after the engineering plan."}</p>}
          </div>
          {engineeringPlan !== undefined && <EngineeringPlanReview plan={engineeringPlan} />}
          {result?.structuredContent["schema"] === "ps3d-agent-handshake/1" && <section className={`agent-contract-summary ${String(result.structuredContent["status"])}`} aria-label="PS3D collaboration agent result"><header><div><span>STATELESS COLLABORATION AGENT</span><strong>{String(result.structuredContent["status"]).replaceAll("-", " ")}</strong></div><b>{experienceLevel}</b></header><p>The host AI handles conversation and judgment; PS3D validates registered commands, stable IDs, project contracts, and recovery steps. No hidden model or CAD change ran during this handshake.</p>{agentFeedback.length > 0 && <ul>{agentFeedback.map((item, index) => <li key={`${String(item["code"])}-${index}`}><strong>{String(item["code"])}</strong><span>{String(item["message"])}</span><small>{String(item["recovery"])}</small></li>)}</ul>}</section>}
          {matches.length > 0 && <div className="ai-recipe-results">{matches.map((match) => <article key={String(match["id"])}><header><strong>{String(match["title"])}</strong><span>{String(match["previewPolicy"])}</span></header><p>{String(match["intent"])}</p><dl><div><dt>Tool</dt><dd>{String(match["mcpTool"])}</dd></div><div><dt>Workspace</dt><dd>{String(match["workspace"])}</dd></div></dl><pre>{JSON.stringify(match["argumentTemplate"], null, 2)}</pre><small>{String(match["note"])}</small></article>)}</div>}
        </section>

        <section className="ai-connection-center" aria-label="AI host connection setup">
          <header><div><span>CONNECT AI</span><h3>Build once. Launch Node directly.</h3><p>The direct server command keeps stdout reserved for MCP JSON. Enter the repository path yourself; PS3D does not scan this computer.</p></div><span className={`connection-state ${connectionStatus}`} aria-live="polite">{statusLabel(connectionStatus)}</span></header>
          <div className="connection-config-grid">
            <article><h4>Generic stdio contract</h4><pre>{GENERIC_STDIO_CONFIG}</pre><button onClick={() => void copyText(GENERIC_STDIO_CONFIG, "generic")}>{copiedLabel === "generic" ? "Copied" : "Copy generic setup"}</button></article>
            <article><h4>Starter instruction</h4><pre>{STARTER_PROMPT}</pre><button onClick={() => void copyText(STARTER_PROMPT, "prompt")}>{copiedLabel === "prompt" ? "Copied" : "Copy starter prompt"}</button></article>
          </div>
        </section>

        <section className="ai-connection-center remote-host-center" aria-label="Remote AI host connection" ref={remoteSectionRef}>
          <header>
            <div><span>CONNECT A REMOTE HOST</span><h3>One URL for Claude, Cursor and VS Code.</h3><p>The deployed endpoint speaks MCP over HTTPS with OAuth 2.1 sign-in or a personal token from MCP Access. Connecting a host never hands it the open browser project; you choose what to share per call.</p></div>
            <button className="remote-test" onClick={() => void testRemoteEndpoint()} disabled={remoteProbing}>{remoteProbing ? "Testing…" : "Test connection"}</button>
          </header>
          {remoteProbe !== undefined && <div className={`remote-probe ${remoteProbe.state}`} role="status"><strong>{remoteProbe.headline}</strong><span>{remoteProbe.detail}</span></div>}
          <div className="connection-config-grid remote-recipe-grid">
            {hostRecipes.map((recipe) => <article key={recipe.id}>
              <h4>{recipe.label}</h4>
              <pre className={recipe.kind === "steps" ? "recipe-steps" : ""}>{recipe.body}</pre>
              <small>{recipe.note}</small>
              <button onClick={() => void copyText(recipe.kind === "steps" ? remoteMcpUrl(location.origin) : recipe.body, recipe.id)}>{copiedLabel === recipe.id ? "Copied" : recipe.kind === "command" ? "Copy command" : recipe.kind === "json" ? "Copy config" : "Copy the URL"}</button>
            </article>)}
          </div>
          <small className="remote-recipe-note">Endpoint <code>{remoteMcpUrl(location.origin)}</code> · sign-in and personal tokens live in <a href="/access">MCP Access</a> · config shapes follow each host's current MCP documentation.</small>
        </section>
      </> : <>
        <div className="tool-grid">{WORKBENCH_MCP_TOOLS.map((tool) => <button key={tool.name} className={!pythonSelected && selected.name === tool.name ? "selected" : ""} onClick={() => props.onSelect(`mcp-tool:${tool.name}`)}><header><span className="access-label">{tool.annotations.readOnlyHint ? "Read-only" : "Approval required"}</span><CapabilityBadge level="preview" /></header><strong>{FRIENDLY_TOOL_LABELS[tool.name] ?? tool.title}</strong><small>{tool.name}</small><p>{tool.description}</p></button>)}<button className={pythonSelected ? "selected" : ""} onClick={() => props.onSelect("automation:python-sdk")}><header><span className="access-label">Adapter</span><CapabilityBadge level="preview" /></header><strong>Connect from Python</strong><small>sdk/python/ps3d_client/client.py</small><p>Dependency-free dual-era client with guide, command discovery, inspection, analysis, preview, and confirmed apply helpers.</p></button></div>
        <section className="advanced-adapter"><header><strong>Common host adapter shape</strong><span>Advanced · host wrappers differ</span></header><pre>{COMMON_HOST_ADAPTER}</pre><button onClick={() => void copyText(COMMON_HOST_ADAPTER, "adapter")}>{copiedLabel === "adapter" ? "Copied" : "Copy adapter JSON"}</button></section>
      </>}

      <section className="protocol-console" aria-live="polite"><header><span className={connectionStatus === "error" ? "error" : connectionStatus === "verified" ? "ready" : "setup"} /><strong>{pythonSelected ? "Python linking example" : "Built-in pure-handler result"}</strong><small>{pythonSelected ? "display only · run in approved environment" : "not an external-host handshake · no credentials"}</small></header><pre>{pythonSelected ? PYTHON_EXAMPLE : result === undefined ? "Run the AI guide, command finder, or selected advanced tool. External hosts use the prebuilt stdio server; this panel tests the same pure handlers in-browser." : JSON.stringify(result.structuredContent, null, 2)}</pre></section>
    </section>

    <aside className="inspector-panel" aria-label={pythonSelected ? "Python linking inspector" : "MCP inspector"}>
      <div className="inspector-title"><div><p>AI collaboration</p><h2>{pythonSelected ? "Connect from Python" : FRIENDLY_TOOL_LABELS[selected.name] ?? selected.title}</h2></div><CapabilityBadge level="preview" /></div>
      {pythonSelected ? <>
        <section className="tool-detail"><code>sdk/python/ps3d_client/client.py</code><p>A standard-library client with modern server discovery and legacy fallback. It launches only the caller-supplied argv, never a shell.</p><dl className="compact-facts"><div><dt>Dependencies</dt><dd>Python standard library</dd></div><div><dt>Transport</dt><dd>MCP stdio</dd></div><div><dt>Protocol</dt><dd>auto / modern / legacy</dd></div><div><dt>Network code</dt><dd>none</dd></div></dl></section>
        <section className="inspector-section"><header><strong>Connect from Python</strong><span>explicit argv</span></header><pre className="config-code python-code">{PYTHON_EXAMPLE}</pre><button onClick={() => void copyText(PYTHON_EXAMPLE, "python")}>{copiedLabel === "python" ? "Copied" : "Copy Python example"}</button></section>
        <section className="security-list"><header><strong>Client boundary</strong></header>{["Direct Node server command", "No shell interpolation", "No automatic file discovery", "No network code", "No secret lookup"].map((item) => <div key={item}><span aria-hidden="true">✓</span>{item}</div>)}</section>
        <div className="scope-note"><strong>Execution deferred on this system</strong><p>Build and run the subprocess only in a personal or IT-approved development environment.</p></div>
      </> : <>
        <section className="tool-detail"><details><summary>Protocol details</summary><code>{selected.name}</code></details><p>{selected.description}</p><dl className="compact-facts"><div><dt>Access</dt><dd>{selected.annotations.readOnlyHint ? "read-only" : "approval required"}</dd></div><div><dt>External write</dt><dd>none</dd></div><div><dt>Idempotent</dt><dd>{selected.annotations.idempotentHint ? "yes" : "no"}</dd></div><div><dt>Open world</dt><dd>no</dd></div></dl>
          {view === "advanced" && (selected.name === "ps3d_agent_handshake" || selected.name === "ps3d_plan_engineering_intent" || selected.name === "ps3d_find_commands") && <div className="advanced-request-inputs"><label className="engineering-request"><span>Engineering request</span><textarea value={goal} maxLength={12_000} rows={4} onChange={(event) => setGoal(event.target.value)} placeholder="Describe the required part, assembly, interfaces, dimensions, standards, and evidence you already have." /><small>{goal.length.toLocaleString()} / 12,000 characters</small></label><label><span>Workspace</span><select value={goalWorkspace} onChange={(event) => setGoalWorkspace(event.target.value as WorkspaceId | "all")}><option value="all">All workspaces</option>{WORKSPACES.map((workspace) => <option key={workspace} value={workspace}>{workspace}</option>)}</select></label>{selected.name !== "ps3d_find_commands" && <label><span>Explanation level</span><select value={experienceLevel} onChange={(event) => setExperienceLevel(event.target.value as Ps3dExperienceLevel)}><option value="child">Child</option><option value="beginner">Beginner</option><option value="engineer">Engineer</option><option value="advanced">Advanced</option><option value="phd">PhD / research</option></select></label>}</div>}
          {(selected.name === "ps3d_preview_operation" || selected.name === "ps3d_apply_preview") && <label className="demo-intent"><span>Visible built-in test intent</span><select value={demoIntent} onChange={(event) => setDemoIntent(event.target.value as DemoIntent)}><option value="part-edge">Part edge treatment +1 mm</option><option value="surface-crown">Surface crown +2 mm</option><option value="drawing-tolerance">General linear tolerance +0.05 mm</option><option value="vehicle-state">Toggle design ride / full bump</option></select><pre>{JSON.stringify(demoOperation, null, 2)}</pre></label>}
          <button className="primary full" disabled={busy || (selected.name === "ps3d_apply_preview" && pending === undefined)} onClick={() => void run()}>{busy ? "Testing…" : selected.name === "ps3d_apply_preview" ? "Confirm exact visible preview and apply" : "Run built-in handler test"}</button>
          {selected.name === "ps3d_apply_preview" && <small className="consent-copy">{pending === undefined ? "A matching preview at this revision is required first." : `Receipt ready for revision ${pending.projectRevision}: ${pending.receipt.slice(0, 12)}…`}</small>}
          {selected.name === "ps3d_preview_electromechanical" && <><button className="primary full" onClick={props.onReviewElectromechanical}>Open full circuit → 3D review</button><small className="consent-copy">Apply stays inside the complete replacement dialog; this test cannot silently assert approval.</small></>}
        </section>
        <section className="inspector-section"><header><strong>Direct local setup</strong><span>stdio</span></header><pre className="config-code">{GENERIC_STDIO_CONFIG}</pre><button onClick={() => void copyText(GENERIC_STDIO_CONFIG, "inspector-config")}>{copiedLabel === "inspector-config" ? "Copied" : "Copy setup"}</button></section>
        <section className="security-list"><header><strong>Closed boundary</strong></header>{["No filesystem or browser access", "No network access", "No environment secrets", "1 MB input limit", "Exact candidate + revision receipt"].map((item) => <div key={item}><span aria-hidden="true">✓</span>{item}</div>)}</section>
        <div className="scope-note"><strong>Detached-project boundary</strong><p>External AI calls do not control the open browser project. The host must supply a complete project and the user must review and open or import the returned copy.</p></div>
      </>}
    </aside>
  </>;
}

function createDemoOperation(project: WorkbenchProject, intent: DemoIntent): WorkbenchOperation {
  const envelope = { operationId: `operation:guided-${intent}-r${project.revision}`, expectedRevision: project.revision } as const;
  if (intent === "part-edge") return { ...envelope, kind: "set-part-parameter", parameter: "edgeTreatmentMm", value: Math.min(25, project.part.edgeTreatmentMm + 1) };
  if (intent === "drawing-tolerance") return { ...envelope, kind: "set-drawing-general-tolerance", linearMm: Math.min(10, (project.drawing.generalToleranceLinearMm ?? 0.2) + 0.05), angularDeg: project.drawing.generalToleranceAngularDeg ?? 0.5 };
  if (intent === "vehicle-state") return { ...envelope, kind: "set-vehicle-simulation-state", state: project.vehicle.state === "full-bump" ? "design-ride" : "full-bump" };
  return { ...envelope, kind: "set-surface-parameter", parameter: "crownMm", value: Math.min(80, project.surface.crownMm + 2) };
}

function statusLabel(status: ConnectionStatus): string {
  if (status === "testing") return "Testing built-in handler";
  if (status === "verified") return "Built-in handler verified";
  if (status === "error") return "Handler returned an error";
  return "Setup only · no host connected";
}

function localError(code: string, message: string): WorkbenchMcpResult {
  return { content: [{ type: "text", text: `${code}: ${message}` }], structuredContent: { code, message }, isError: true };
}

function EngineeringPlanReview({ plan }: { readonly plan: EngineeringIntentPlan }): React.JSX.Element {
  const blockingQuestions = plan.questions.filter((question) => question.blocks !== "release");
  return <section className={`engineering-intent-review ${plan.status}`} aria-label="Engineering intent plan">
    <header><div><span>ENGINEERING BUILD PLAN</span><strong>{plan.interpretation.primaryObject}</strong></div><b>{plan.status.replaceAll("-", " ")}</b></header>
    <div className="engineering-plan-metrics"><div><span>Scope</span><strong>{plan.interpretation.scope}</strong></div><div><span>Definitions</span><strong>{plan.partDefinitions.length}</strong></div><div><span>Assembly packages</span><strong>{plan.assemblyPackages.length}</strong></div><div><span>Blocking questions</span><strong>{blockingQuestions.length}</strong></div><div><span>Confidence</span><strong>{Math.round(plan.interpretation.confidence * 100)}%</strong></div></div>
    {plan.questions.length > 0 && <div className="engineering-question-list"><h4>Inputs PS3D will not guess</h4>{plan.questions.map((question) => <article key={question.id}><header><strong>{question.code}</strong><span>{question.blocks}</span></header><p>{question.prompt}</p><small>{question.reason}</small></article>)}</div>}
    <div className="engineering-plan-columns">
      <section><h4>Reusable part definitions</h4>{plan.partDefinitions.map((part) => <article key={part.id}><header><strong>{part.name}</strong><span>{part.quantity === null ? "quantity needed" : `qty ${part.quantity}`}</span></header><p>{part.baseStrategy}</p><ol>{part.features.map((feature) => <li key={feature.id}><span>{feature.order}</span><div><strong>{feature.kind}</strong><small>{feature.ps3dCapability} · {feature.purpose}</small></div></li>)}</ol></article>)}</section>
      <section><h4>Assembly approval order</h4>{plan.assemblyPackages.length === 0 ? <p className="empty-plan-note">Standalone part: review its full feature history before candidate creation.</p> : plan.assemblyPackages.map((assembly) => <article key={assembly.id}><header><strong>{assembly.sequence}. {assembly.name}</strong><span>{assembly.status}</span></header><p>{assembly.approvalGate}</p><small>{assembly.childDefinitionIds.length} child definition(s) · {assembly.mates.length} mate plan(s)</small></article>)}</section>
    </div>
    <footer><strong>Next action</strong><span>{plan.execution.nextAction}</span><small>No CAD change ran. Candidate creation remains behind exact preview and approval.</small></footer>
  </section>;
}
