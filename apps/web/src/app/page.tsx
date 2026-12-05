"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { WorkflowEditor } from "./editor";
import { api, type Execution, type Team, type User, type Workflow } from "@/lib/api";
import { useSession } from "@/lib/store";
import { ThemeToggle } from "@/lib/theme";

type View = "overview" | "workflows" | "teams" | "executions" | "integrations";
type GeneratedWorkflow = Pick<Workflow, "name" | "description" | "nodes" | "connections" | "status">;

const navigation: Array<{ id: View; label: string; icon: string }> = [
  { id: "overview", label: "Overview", icon: "◫" },
  { id: "workflows", label: "My workflows", icon: "⌘" },
  { id: "teams", label: "Team workspaces", icon: "♧" },
  { id: "executions", label: "Execution history", icon: "◷" },
  { id: "integrations", label: "Integrations", icon: "⤳" }
];

function formatDate(value?: string) {
  if (!value) return "—";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function duration(value?: number) {
  if (value === undefined) return "—";
  if (value < 1000) return `${value} ms`;
  return `${(value / 1000).toFixed(1)} s`;
}

function Status({ value }: { value: string }) {
  return <span className={`status-pill status-${value}`}><i />{value}</span>;
}

export default function Home() {
  const { token, user, setSession, clearSession } = useSession();
  const [booted, setBooted] = useState(false);
  const [view, setView] = useState<View>("overview");
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [executions, setExecutions] = useState<Execution[]>([]);
  const [integrationConnected, setIntegrationConnected] = useState(false);
  const [slackConnected, setSlackConnected] = useState(false);
  const [discordConnected, setDiscordConnected] = useState(false);
  const [editorWorkflow, setEditorWorkflow] = useState<Workflow | null>(null);
  const [editorSeed, setEditorSeed] = useState<GeneratedWorkflow | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("register");
  const [authName, setAuthName] = useState("");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [prompt, setPrompt] = useState("");
  const [createError, setCreateError] = useState("");
  const [generating, setGenerating] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [globalError, setGlobalError] = useState("");
  const [selectedExecution, setSelectedExecution] = useState<Execution | null>(null);
  const [runWorkflow, setRunWorkflow] = useState<Workflow | null>(null);
  const [runInput, setRunInput] = useState("");
  const [runBusy, setRunBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Workflow | null>(null);
  const [teamName, setTeamName] = useState("");

  useEffect(() => {
    const saved = sessionStorage.getItem("agentflow-token");
    if (!saved) {
      setBooted(true);
      return;
    }
    api<User>("/auth/me", saved).then((profile) => setSession(saved, profile))
      .catch(() => sessionStorage.removeItem("agentflow-token"))
      .finally(() => setBooted(true));
  }, [setSession]);

  useEffect(() => {
    if (token) sessionStorage.setItem("agentflow-token", token);
    else sessionStorage.removeItem("agentflow-token");
  }, [token]);

  const refresh = useCallback(async () => {
    if (!token) return;
    const [nextWorkflows, nextExecutions, integrations, nextTeams] = await Promise.all([
      api<Workflow[]>("/workflows", token),
      api<Execution[]>("/executions", token),
      api<Array<{ serviceName: string; connectionStatus: string }>>("/integrations", token),
      api<Team[]>("/teams", token)
    ]);
    setWorkflows(nextWorkflows);
    setExecutions(nextExecutions);
    setTeams(nextTeams);
    setSelectedExecution((current) => current ? nextExecutions.find((item) => item._id === current._id) ?? current : null);
    setIntegrationConnected(integrations.some((item) => item.serviceName === "google" && item.connectionStatus === "connected"));
    setSlackConnected(integrations.some((item) => item.serviceName === "slack" && item.connectionStatus === "connected"));
    setDiscordConnected(integrations.some((item) => item.serviceName === "discord" && item.connectionStatus === "connected"));
  }, [token]);

  useEffect(() => {
    if (!token) return;
    refresh().catch((error: unknown) => setGlobalError(error instanceof Error ? error.message : "Could not load your workspace."));
    const interval = window.setInterval(() => {
      refresh().catch((error: unknown) => setGlobalError(error instanceof Error ? error.message : "Could not refresh activity."));
    }, 5000);
    return () => window.clearInterval(interval);
  }, [token, refresh]);

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const integration = search.get("integration");
    if (integration) {
      if (integration === "connected") setGlobalError("");
      else setGlobalError("Google connection could not be completed. Check your API configuration and try again.");
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  const stats = useMemo(() => ({
    total: workflows.length,
    active: workflows.filter((workflow) => workflow.status === "active").length,
    completed: executions.filter((execution) => execution.status === "completed").length,
    failed: executions.filter((execution) => execution.status === "failed").length
  }), [workflows, executions]);

  const submitAuth = async (event: React.FormEvent) => {
    event.preventDefault();
    setAuthBusy(true);
    setGlobalError("");
    try {
      const result = await api<{ token: string; user: User }>(`/auth/${authMode}`, null, {
        method: "POST",
        body: JSON.stringify(authMode === "register"
          ? { name: authName, email: authEmail, password: authPassword }
          : { email: authEmail, password: authPassword })
      });
      setSession(result.token, result.user);
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : "Authentication failed.");
    } finally {
      setAuthBusy(false);
    }
  };

  const openNew = () => {
    setPrompt("");
    setCreateError("");
    setEditorWorkflow(null);
    setEditorSeed(null);
    setCreateOpen(true);
    setGlobalError("");
  };

  const generate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token) return;
    setGenerating(true);
    setGlobalError("");
    setCreateError("");
    try {
      const generated = await api<GeneratedWorkflow>("/ai/generate-workflow", token, {
        method: "POST", body: JSON.stringify({ prompt })
      });
      setEditorWorkflow(null);
      setEditorSeed(generated);
      setCreateOpen(false);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "Could not generate a workflow.");
    } finally {
      setGenerating(false);
    }
  };

  const saveWorkflow = async (definition: Pick<Workflow, "name" | "description" | "nodes" | "connections">) => {
    if (!token) throw new Error("Please sign in again.");
    if (editorWorkflow) {
      await api(`/workflows/${editorWorkflow._id}`, token, { method: "PUT", body: JSON.stringify({ ...definition, status: editorWorkflow.status }) });
    } else {
      await api("/workflows", token, { method: "POST", body: JSON.stringify({ ...definition, status: "draft" }) });
    }
    setEditorWorkflow(null);
    setEditorSeed(null);
    setCreateOpen(false);
    await refresh();
  };

  const executeWorkflow = async () => {
    if (!runWorkflow || !token) return;
    setRunBusy(true);
    setGlobalError("");
    try {
      const execution = await api<Execution>(`/workflows/${runWorkflow._id}/execute`, token, {
        method: "POST", body: JSON.stringify({ input: runInput })
      });
      setRunWorkflow(null);
      setRunInput("");
      setView("executions");
      setSelectedExecution(execution);
      await refresh();
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : "Could not start this workflow.");
    } finally {
      setRunBusy(false);
    }
  };

  const retryExecution = async (execution: Execution) => {
    if (!token) return;
    try {
      const retried = await api<Execution>(`/executions/${execution._id}/retry`, token, { method: "POST" });
      setSelectedExecution(retried);
      await refresh();
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : "Could not retry this execution.");
    }
  };

  const deleteWorkflow = async () => {
    if (!deleteTarget || !token) return;
    try {
      await api(`/workflows/${deleteTarget._id}`, token, { method: "DELETE" });
      setDeleteTarget(null);
      await refresh();
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : "Could not delete the workflow.");
    }
  };

  const toggleWorkflow = async (workflow: Workflow) => {
    if (!token) return;
    const status = workflow.status === "active" ? "paused" : "active";
    try {
      await api(`/workflows/${workflow._id}`, token, {
        method: "PUT",
        body: JSON.stringify({
          name: workflow.name,
          description: workflow.description,
          nodes: workflow.nodes,
          connections: workflow.connections,
          status
        })
      });
      await refresh();
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : "Could not update the workflow status.");
    }
  };

  const connectGoogle = async () => {
    if (!token) return;
    try {
      const result = await api<{ url: string }>("/integrations/google/connect", token);
      window.location.assign(result.url);
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : "Could not start Google authorization.");
    }
  };

  const disconnectGoogle = async () => {
    if (!token) return;
    try {
      await api("/integrations/google", token, { method: "DELETE" });
      setIntegrationConnected(false);
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : "Could not disconnect Google.");
    }
  };

  const configureWebhook = async (service: "slack" | "discord", webhookUrl: string) => {
    if (!token) throw new Error("Please sign in again.");
    try {
      await api(`/integrations/${service}`, token, { method: "PUT", body: JSON.stringify({ webhookUrl }) });
      await refresh();
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : `Could not connect ${service}.`);
      throw error;
    }
  };

  const disconnectWebhook = async (service: "slack" | "discord") => {
    if (!token) return;
    try {
      await api(`/integrations/${service}`, token, { method: "DELETE" });
      await refresh();
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : `Could not disconnect ${service}.`);
    }
  };

  const createTeamWorkspace = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token) return;
    try {
      await api<Team>("/teams", token, { method: "POST", body: JSON.stringify({ name: teamName }) });
      setTeamName("");
      await refresh();
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : "Could not create the team workspace.");
    }
  };

  const addTeamMember = async (teamId: string, email: string) => {
    if (!token) return;
    try {
      await api<Team>(`/teams/${teamId}/members`, token, { method: "POST", body: JSON.stringify({ email }) });
      await refresh();
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : "Could not add that team member.");
      throw error;
    }
  };

  const removeTeamMember = async (teamId: string, memberId: string) => {
    if (!token) return;
    try {
      await api(`/teams/${teamId}/members/${memberId}`, token, { method: "DELETE" });
      await refresh();
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : "Could not remove that team member.");
    }
  };

  const deleteTeamWorkspace = async (teamId: string) => {
    if (!token || !window.confirm("Delete this team workspace? Shared workflows will become personal to their owners.")) return;
    try {
      await api(`/teams/${teamId}`, token, { method: "DELETE" });
      await refresh();
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : "Could not delete the team workspace.");
    }
  };

  const shareWorkflowWithTeam = async (workflowId: string, teamId: string | null) => {
    if (!token) return;
    try {
      await api(`/workflows/${workflowId}/team`, token, {
        method: "PUT",
        body: JSON.stringify({ teamId })
      });
      await refresh();
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : "Could not update workflow sharing.");
    }
  };

  if (!booted) return <div className="loading-screen"><div className="brand-mark">A</div><span>Opening your workspace…</span></div>;
  if (!token || !user) return (
    <main className="auth-page">
      <div className="auth-decoration decor-one" /><div className="auth-decoration decor-two" />
      <div className="auth-brand"><div className="brand-mark">A</div><span>AgentFlow<span className="brand-ai"> AI</span></span></div>
      <ThemeToggle className="auth-theme-toggle" />
      <section className="auth-card">
        <div className="eyebrow"><span className="pulse-dot" /> YOUR WORKFLOW, ON AUTOPILOT</div>
        <h1>{authMode === "register" ? "Make busywork a thing of the past." : "Welcome back."}</h1>
        <p className="auth-subtitle">Describe what you need done. AgentFlow turns it into a workflow you can trust.</p>
        {globalError && <div className="toast error">{globalError}</div>}
        <form onSubmit={(event) => void submitAuth(event)} className="auth-form">
          {authMode === "register" && <label className="field-label">Your name<input required autoComplete="name" value={authName} onChange={(event) => setAuthName(event.target.value)} placeholder="Alex Morgan" /></label>}
          <label className="field-label">Email address<input required type="email" autoComplete="email" value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} placeholder="you@company.com" /></label>
          <label className="field-label">Password<input required type="password" minLength={authMode === "register" ? 8 : 1} autoComplete={authMode === "register" ? "new-password" : "current-password"} value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} placeholder={authMode === "register" ? "At least 8 characters" : "Your password"} /></label>
          <button className="button button-primary auth-submit" disabled={authBusy}>{authBusy ? "Please wait…" : authMode === "register" ? "Create your account" : "Sign in"}<span>→</span></button>
        </form>
        <div className="auth-switch">{authMode === "register" ? "Already have an account?" : "New to AgentFlow?"} <button onClick={() => { setAuthMode(authMode === "register" ? "login" : "register"); setGlobalError(""); }}>{authMode === "register" ? "Sign in" : "Create account"}</button></div>
        <div className="auth-footnote"><span>✦</span> Workflows execute only when you choose to run them.</div>
      </section>
      <div className="auth-bottom">AI-powered automation, made human.</div>
    </main>
  );

  if (editorWorkflow || editorSeed) return <WorkflowEditor
    existing={editorWorkflow} seed={editorSeed ?? undefined}
    onSave={saveWorkflow}
    onClose={() => { setEditorWorkflow(null); setEditorSeed(null); }}
  />;

  const recent = executions.slice(0, 5);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <button className="sidebar-brand" onClick={() => setView("overview")}><div className="brand-mark">A</div><span>AgentFlow<span className="brand-ai"> AI</span></span></button>
        <div className="workspace-switch"><span className="workspace-avatar">{user.name.slice(0, 1).toUpperCase()}</span><div><strong>Personal workspace</strong><small>{user.email}</small></div><span className="chevron">⌄</span></div>
        <div className="nav-caption">WORKSPACE</div>
        <nav className="main-nav">{navigation.map((item) => <button key={item.id} className={view === item.id ? "nav-item active" : "nav-item"} onClick={() => setView(item.id)}><span className="nav-icon">{item.icon}</span>{item.label}{item.id === "executions" && executions.some((run) => ["queued", "running"].includes(run.status)) && <i className="nav-live" />}</button>)}</nav>
        <div className="sidebar-bottom">
          <div className="sidebar-upgrade"><div className="upgrade-icon">✦</div><strong>Good things take flow.</strong><p>Build your first automation and get your time back.</p><button onClick={openNew}>Create a workflow <span>→</span></button></div>
          <div className="profile-button"><span className="profile-avatar">{user.name.slice(0, 1).toUpperCase()}</span><span className="profile-name"><strong>{user.name}</strong><small>Personal plan</small></span><button aria-label="Sign out" className="logout-button" onClick={() => clearSession()}>↪</button></div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar"><div className="breadcrumb">Workspace <span>/</span> <strong>{navigation.find((item) => item.id === view)?.label}</strong></div><div className="topbar-actions"><span className={`connection-indicator ${integrationConnected ? "connected" : ""}`}><i />{integrationConnected ? "Google connected" : "No integrations"}</span><ThemeToggle /><button className="button button-primary button-small" onClick={openNew}><span>＋</span> New workflow</button></div></header>
        <div className="page-content">
          {globalError && <div className="toast error global-toast">{globalError}<button onClick={() => setGlobalError("")}>×</button></div>}
          {view === "overview" && <>
            <section className="welcome-row"><div><div className="eyebrow"><span className="pulse-dot" /> YOUR AUTOMATION HQ</div><h1>Good {new Date().getHours() < 12 ? "morning" : new Date().getHours() < 18 ? "afternoon" : "evening"}, {user.name.split(" ")[0]} <span className="wave">✦</span></h1><p>Your ideas are ready to become your next great workflow.</p></div><button className="button button-primary" onClick={openNew}>＋ Create a workflow</button></section>
            <section className="stats-grid">
              <StatCard label="Total workflows" value={stats.total} icon="⌘" detail={stats.total ? "Ready when you are" : "Your automation journey starts here"} tone="purple" />
              <StatCard label="Active workflows" value={stats.active} icon="↗" detail="Currently turned on" tone="blue" />
              <StatCard label="Successful runs" value={stats.completed} icon="✓" detail={stats.failed ? `${stats.failed} need attention` : "Smooth sailing so far"} tone="green" />
              <StatCard label="Connected apps" value={integrationConnected ? 1 : 0} icon="⤳" detail={integrationConnected ? "Google Workspace" : "Connect an app to get started"} tone="orange" />
            </section>
            <section className="content-grid">
              <div className="panel workflow-panel"><div className="section-heading"><div><h2>Your workflows</h2><p>The routines that give you time back.</p></div><button className="text-button" onClick={() => setView("workflows")}>View all <span>→</span></button></div>
                {workflows.length ? <div className="workflow-list">{workflows.slice(0, 4).map((workflow) => <WorkflowRow key={workflow._id} workflow={workflow} onEdit={() => { setEditorWorkflow(workflow); setEditorSeed(null); }} onRun={() => { setRunWorkflow(workflow); setRunInput(""); }} onToggle={() => void toggleWorkflow(workflow)} />)}</div> : <EmptyState onCreate={openNew} />}
              </div>
              <div className="panel activity-panel"><div className="section-heading"><div><h2>Recent activity</h2><p>Everything that’s happened, at a glance.</p></div><button className="icon-button subtle" onClick={() => setView("executions")} aria-label="View all executions">↗</button></div>
                {recent.length ? <div className="activity-list">{recent.map((execution) => <button className="activity-row" key={execution._id} onClick={() => { setSelectedExecution(execution); setView("executions"); }}><span className={`activity-icon activity-${execution.status}`}>{execution.status === "completed" ? "✓" : execution.status === "failed" ? "!" : "◷"}</span><span className="activity-main"><strong>{execution.workflowName}</strong><small>{formatDate(execution.createdAt)}</small></span><Status value={execution.status} /></button>)}</div> : <div className="activity-empty"><span>◷</span><strong>Nothing running yet</strong><p>Run a workflow and its activity will show up here.</p></div>}
              </div>
            </section>
            {!integrationConnected && <section className="integration-banner"><div className="banner-art"><span>G</span><i>✦</i></div><div><strong>Bring your tools into the flow</strong><p>Connect Google to let workflows send email and update your spreadsheets.</p></div><button className="button button-secondary" onClick={() => setView("integrations")}>Explore integrations <span>→</span></button></section>}
          </>}

          {view === "workflows" && <><PageHeading eyebrow="YOUR AUTOMATION LIBRARY" title="My workflows" description="Every repeatable task, handled your way." action={<button className="button button-primary" onClick={openNew}>＋ New workflow</button>} />
            {workflows.length ? <div className="workflow-cards">{workflows.map((workflow) => <WorkflowCard key={workflow._id} workflow={workflow} onEdit={() => { setEditorWorkflow(workflow); setEditorSeed(null); }} onRun={() => { setRunWorkflow(workflow); setRunInput(""); }} onDelete={() => setDeleteTarget(workflow)} onToggle={() => void toggleWorkflow(workflow)} />)}</div> : <div className="panel empty-large"><EmptyState onCreate={openNew} /></div>}
          </>}

          {view === "teams" && <>
            <PageHeading eyebrow="WORK TOGETHER" title="Team workspaces" description="Share workflows with people who already have an AgentFlow account." />
            <form className="panel team-create-form" onSubmit={(event) => void createTeamWorkspace(event)}>
              <label className="field-label">Create a team workspace<input required maxLength={80} value={teamName} onChange={(event) => setTeamName(event.target.value)} placeholder="e.g. Marketing team" /></label>
              <button className="button button-primary" disabled={!teamName.trim()}>Create team</button>
            </form>
            {teams.length ? <div className="team-grid">{teams.map((team) => <TeamWorkspaceCard
              key={team._id}
              team={team}
              currentUserId={user.id}
              workflows={workflows.filter((workflow) => workflow.userId === user.id)}
              onAddMember={(email) => addTeamMember(team._id, email)}
              onRemoveMember={(memberId) => void removeTeamMember(team._id, memberId)}
              onShareWorkflow={(workflowId, teamId) => void shareWorkflowWithTeam(workflowId, teamId)}
              onDeleteTeam={() => void deleteTeamWorkspace(team._id)}
            />)}</div> : <div className="panel team-empty"><h3>No team workspaces yet</h3><p>Create a team, then add people by the email address on their registered AgentFlow account.</p></div>}
          </>}

          {view === "executions" && <><PageHeading eyebrow="THE FULL PICTURE" title="Execution history" description="Track progress, inspect results, and recover from failures." />
            <div className="panel execution-panel"><div className="table-head"><span>WORKFLOW</span><span>STARTED</span><span>DURATION</span><span>STATUS</span></div>
              {executions.length ? executions.map((execution) => <button className={`execution-row ${selectedExecution?._id === execution._id ? "selected" : ""}`} key={execution._id} onClick={() => setSelectedExecution(execution)}><span className="execution-workflow"><span className={`run-glyph run-${execution.status}`}>{execution.status === "completed" ? "✓" : execution.status === "failed" ? "!" : "◷"}</span><strong>{execution.workflowName}</strong></span><span>{formatDate(execution.startedAt ?? execution.createdAt)}</span><span>{duration(execution.duration)}</span><Status value={execution.status} /></button>) : <div className="table-empty"><span>◷</span><h3>No executions yet</h3><p>When you run a workflow, its progress and results will appear here.</p><button className="button button-secondary" onClick={() => setView("workflows")}>Browse workflows</button></div>}
            </div>
            {selectedExecution && <ExecutionDetails execution={selectedExecution} onRetry={() => void retryExecution(selectedExecution)} onClose={() => setSelectedExecution(null)} />}
          </>}

          {view === "integrations" && <><PageHeading eyebrow="YOUR CONNECTED WORKSPACE" title="Integrations" description="Give your workflows access to the tools you already use." />
            <div className="integration-grid"><IntegrationCard title="Google Workspace" description="Send messages with Gmail and append rows to Google Sheets." logo="G" connected={integrationConnected} onConnect={() => void connectGoogle()} onDisconnect={() => void disconnectGoogle()} />
              <WebhookIntegrationCard service="slack" title="Slack" description="Send workflow updates to a Slack channel using an incoming webhook." logo="S" connected={slackConnected} onSave={(url) => configureWebhook("slack", url)} onDisconnect={() => void disconnectWebhook("slack")} />
              <WebhookIntegrationCard service="discord" title="Discord" description="Send workflow updates to a Discord channel using a webhook." logo="D" connected={discordConnected} onSave={(url) => configureWebhook("discord", url)} onDisconnect={() => void disconnectWebhook("discord")} />
            </div>
            <div className="security-note"><span>♢</span><p><strong>Your connections stay yours.</strong> Google tokens and Slack/Discord webhook URLs are encrypted before storage.</p></div>
          </>}
        </div>
      </main>

      {createOpen && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setCreateOpen(false); }}><section className="create-modal"><button className="modal-close" onClick={() => setCreateOpen(false)} aria-label="Close">×</button><div className="modal-spark">✦</div><div className="eyebrow">LET AI DO THE HEAVY LIFTING</div><h2>What would you like to automate?</h2><p>Describe the repetitive task in plain language. You can review and adjust the workflow before it ever runs.</p>{createError && <div className="toast error">{createError}</div>}<form onSubmit={(event) => void generate(event)}><textarea autoFocus value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={4} maxLength={4000} placeholder="When I get a project update, summarize it and save the key points to a spreadsheet…" /><div className="prompt-footer"><span>{prompt.length}/4000</span><button className="button button-primary" disabled={generating || prompt.trim().length < 10}>{generating ? <><span className="spinner" /> Planning your workflow…</> : <>Generate workflow <span>✦</span></>}</button></div></form><div className="modal-divider"><span>OR START FROM SCRATCH</span></div><button className="manual-create" onClick={() => { setCreateOpen(false); setEditorWorkflow(null); setEditorSeed(null); }}>＋ Build a workflow manually</button></section></div>}

      {runWorkflow && <div className="modal-backdrop"><section className="run-modal"><button className="modal-close" onClick={() => setRunWorkflow(null)} aria-label="Close">×</button><div className="run-modal-icon">▶</div><div className="eyebrow">READY WHEN YOU ARE</div><h2>Run {runWorkflow.name}</h2><p>Provide the information your workflow should process. This run starts immediately.</p><label className="field-label">Workflow input<textarea value={runInput} onChange={(event) => setRunInput(event.target.value)} rows={5} maxLength={20000} placeholder="Paste an email, update, or any text to process…" /></label><div className="run-modal-actions"><button className="button button-secondary" onClick={() => setRunWorkflow(null)}>Cancel</button><button className="button button-primary" onClick={() => void executeWorkflow()} disabled={runBusy}>{runBusy ? "Starting…" : "Run workflow →"}</button></div></section></div>}

      {deleteTarget && <div className="modal-backdrop"><section className="confirm-modal"><div className="delete-icon">!</div><h2>Delete this workflow?</h2><p><strong>{deleteTarget.name}</strong> will be permanently removed. Its execution history will remain.</p><div className="run-modal-actions"><button className="button button-secondary" onClick={() => setDeleteTarget(null)}>Keep workflow</button><button className="button button-danger" onClick={() => void deleteWorkflow()}>Delete workflow</button></div></section></div>}
    </div>
  );
}

function StatCard({ label, value, icon, detail, tone }: { label: string; value: number; icon: string; detail: string; tone: string }) {
  return <div className="stat-card"><div className={`stat-icon ${tone}`}>{icon}</div><span className="stat-label">{label}</span><strong className="stat-value">{value.toString().padStart(2, "0")}</strong><span className="stat-detail">{detail}</span></div>;
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return <div className="empty-state"><div className="empty-illustration"><span className="empty-orbit orbit-a" /><span className="empty-orbit orbit-b" /><span className="empty-center">✦</span><span className="empty-star star-a">·</span><span className="empty-star star-b">·</span></div><h3>A little less busy starts here.</h3><p>Turn a task you repeat into a workflow that runs whenever you need it.</p><button className="button button-secondary" onClick={onCreate}>Create your first workflow <span>→</span></button></div>;
}

function WorkflowRow({ workflow, onEdit, onRun, onToggle }: { workflow: Workflow; onEdit: () => void; onRun: () => void; onToggle: () => void }) {
  return <div className="workflow-row"><div className="workflow-symbol">✦</div><div className="workflow-info"><strong>{workflow.name}</strong><small>{workflow.nodes.length} steps · Updated {formatDate(workflow.updatedAt)}</small></div><Status value={workflow.status} /><button className="row-icon-button" onClick={onToggle} aria-label={workflow.status === "active" ? "Pause workflow" : "Activate workflow"} title={workflow.status === "active" ? "Pause workflow" : "Activate workflow"}>⏻</button><button className="row-icon-button" onClick={onEdit} aria-label={`Edit ${workflow.name}`}>✎</button><button className="run-mini" onClick={onRun}>Run <span>→</span></button></div>;
}

function WorkflowCard({ workflow, onEdit, onRun, onDelete, onToggle }: { workflow: Workflow; onEdit: () => void; onRun: () => void; onDelete: () => void; onToggle: () => void }) {
  return <article className="workflow-card"><div className="workflow-card-top"><div className="workflow-card-symbol">✦</div><Status value={workflow.status} /><button className="card-delete" onClick={onDelete} aria-label={`Delete ${workflow.name}`}>···</button></div><h3>{workflow.name}</h3><p>{workflow.description || "No description yet. Edit the workflow to add one."}</p><div className="card-nodes">{workflow.nodes.map((node) => <span key={node.id} title={node.label}>{node.type.startsWith("trigger") ? "▶" : node.type.startsWith("ai") ? "✦" : node.type.includes("gmail") ? "✉" : "▦"}</span>)}<small>{workflow.nodes.length} steps</small></div><div className="workflow-card-footer"><small>Updated {formatDate(workflow.updatedAt)}</small><div><button className="button button-secondary button-small" onClick={onEdit}>Edit</button><button className="button button-secondary button-small" onClick={onToggle}>{workflow.status === "active" ? "Pause" : "Activate"}</button><button className="button button-primary button-small" onClick={onRun}>Run →</button></div></div></article>;
}

function TeamWorkspaceCard({
  team,
  currentUserId,
  workflows,
  onAddMember,
  onRemoveMember,
  onShareWorkflow,
  onDeleteTeam
}: {
  team: Team;
  currentUserId: string;
  workflows: Workflow[];
  onAddMember: (email: string) => Promise<void>;
  onRemoveMember: (memberId: string) => void;
  onShareWorkflow: (workflowId: string, teamId: string | null) => void;
  onDeleteTeam: () => void;
}) {
  const [email, setEmail] = useState("");
  const [workflowId, setWorkflowId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const isOwner = team.ownerUserId === currentUserId;
  const sharedWorkflows = workflows.filter((workflow) => workflow.teamId === team._id);
  const shareableWorkflows = workflows.filter((workflow) => !workflow.teamId || workflow.teamId === team._id);

  const addMember = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onAddMember(email.trim());
      setEmail("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not add that member.");
    } finally {
      setBusy(false);
    }
  };

  const share = (event: React.FormEvent) => {
    event.preventDefault();
    if (!workflowId) return;
    onShareWorkflow(workflowId, team._id);
    setWorkflowId("");
  };

  return <article className="team-card">
    <div className="team-card-heading"><div><div className="eyebrow">TEAM WORKSPACE</div><h2>{team.name}</h2></div><span className="team-member-count">{team.members.length} members</span>
      {isOwner && <button className="text-button" onClick={onDeleteTeam}>Delete team</button>}
    </div>
    <div className="team-member-list">
      {team.members.map((member) => <div className="team-member-row" key={member.userId}>
        <span className="profile-avatar">{member.name.slice(0, 1).toUpperCase()}</span>
        <span><strong>{member.name}</strong><small>{member.email}</small></span>
        <span className="team-role">{member.role}</span>
        {isOwner && member.userId !== currentUserId && <button className="text-button" onClick={() => onRemoveMember(member.userId)}>Remove</button>}
      </div>)}
    </div>
    {isOwner && <form className="team-inline-form" onSubmit={(event) => void addMember(event)}>
      <label className="field-label">Add an existing AgentFlow user<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="teammate@example.com" /></label>
      <button className="button button-secondary" disabled={busy || !email.trim()}>{busy ? "Adding…" : "Add member"}</button>
    </form>}
    {error && <div className="toast error">{error}</div>}
    <div className="team-shared-workflows">
      <h3>Shared workflows</h3>
      {sharedWorkflows.length ? sharedWorkflows.map((workflow) => <div className="team-shared-row" key={workflow._id}>
        <span>{workflow.name}</span><button className="text-button" onClick={() => onShareWorkflow(workflow._id, null)}>Stop sharing</button>
      </div>) : <p>No workflows shared with this team yet.</p>}
      {shareableWorkflows.length > 0 && <form className="team-inline-form" onSubmit={(event) => share(event)}>
        <label className="field-label">Share one of your workflows<select value={workflowId} onChange={(event) => setWorkflowId(event.target.value)}>
          <option value="">Choose a workflow</option>
          {shareableWorkflows.map((workflow) => <option key={workflow._id} value={workflow._id}>{workflow.name}</option>)}
        </select></label>
        <button className="button button-secondary" disabled={!workflowId}>Share</button>
      </form>}
    </div>
  </article>;
}

function PageHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) {
  return <section className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{action}</section>;
}

function IntegrationCard({ title, description, logo, connected, onConnect, onDisconnect }: { title: string; description: string; logo: string; connected: boolean; onConnect: () => void; onDisconnect: () => void }) {
  return <article className="integration-card"><div className="integration-card-head"><span className="google-logo">{logo}</span><Status value={connected ? "connected" : "disconnected"} /></div><h3>{title}</h3><p>{description}</p><div className="integration-capabilities"><span>✉ Gmail send</span><span>▦ Sheets append</span></div><button className={`button ${connected ? "button-secondary" : "button-primary"}`} onClick={connected ? onDisconnect : onConnect}>{connected ? "Disconnect" : "Connect Google"} <span>{connected ? "×" : "↗"}</span></button></article>;
}

function WebhookIntegrationCard({ service, title, description, logo, connected, onSave, onDisconnect }: {
  service: "slack" | "discord";
  title: string;
  description: string;
  logo: string;
  connected: boolean;
  onSave: (url: string) => Promise<void>;
  onDisconnect: () => void;
}) {
  const [webhookUrl, setWebhookUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await onSave(webhookUrl);
      setWebhookUrl("");
    } catch {
      return;
    } finally {
      setBusy(false);
    }
  };
  return <article className="integration-card">
    <div className="integration-card-head"><span className="google-logo">{logo}</span><Status value={connected ? "connected" : "disconnected"} /></div>
    <h3>{title}</h3><p>{description}</p>
    <form onSubmit={(event) => void submit(event)}>
      <label className="field-label">{title} incoming webhook URL
        <input type="password" autoComplete="new-password" value={webhookUrl} onChange={(event) => setWebhookUrl(event.target.value)} placeholder={`https://${service === "slack" ? "hooks.slack.com/services/…" : "discord.com/api/webhooks/…"}`} />
      </label>
      <button className="button button-primary" type="submit" disabled={busy || !webhookUrl.trim()}>{busy ? "Saving…" : connected ? "Update webhook" : `Connect ${title}`}</button>
      {connected && <button className="button button-secondary" type="button" onClick={onDisconnect} disabled={busy}>Disconnect</button>}
    </form>
  </article>;
}

function ExecutionDetails({ execution, onRetry, onClose }: { execution: Execution; onRetry: () => void; onClose: () => void }) {
  return <aside className="execution-details"><div className="details-heading"><div><div className="eyebrow">RUN DETAILS</div><h2>{execution.workflowName}</h2></div><button className="icon-button subtle" onClick={onClose}>×</button></div><div className="details-meta"><div><small>Execution ID</small><span className="mono">{execution._id.slice(-12)}</span></div><div><small>Started</small><span>{formatDate(execution.startedAt ?? execution.createdAt)}</span></div><div><small>Duration</small><span>{duration(execution.duration)}</span></div><div><small>Status</small><Status value={execution.status} /></div></div>{execution.error && <div className="execution-error"><strong>What happened</strong><p>{execution.error}</p></div>}<div className="task-timeline"><h3>Workflow steps</h3>{execution.tasks.map((task, index) => <div className="task-item" key={`${task.nodeId}-${index}`}><div className={`task-timeline-icon task-${task.status}`}>{task.status === "completed" ? "✓" : task.status === "failed" ? "!" : task.status === "running" ? "◷" : "·"}</div><div className="task-body"><strong>{task.taskName}</strong><small>{task.taskType}</small>{task.error && <p className="task-error">{task.error}</p>}{task.output !== undefined && <pre>{typeof task.output === "string" ? task.output : JSON.stringify(task.output, null, 2)}</pre>}</div><Status value={task.status} /></div>)}</div>{execution.status === "failed" && <button className="button button-primary retry-button" onClick={onRetry}>↻ Retry execution</button>}</aside>;
}
