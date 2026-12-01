import { useCallback } from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { projects as projectsApi } from "../services";
import { useWorkspace } from "../context/WorkspaceContext";
import { useRead } from "../hooks/useRead";
import {
  agencyNames,
  hasDisplayableDetails,
  isIdentifier,
  isProjectSummary,
} from "../projectContext";
import WorkspaceState from "../components/WorkspaceState";
import ProjectEquipment from "../components/ProjectEquipment";
import Swal from "sweetalert2";

function ProjectRecord({ orgId, projectId, profile, back }) {
  const navigate = useNavigate();
  const load = useCallback(async () => {
    const res = await projectsApi.getProject(projectId, orgId);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error("Project unavailable");
    const data = await res.json();
    const project = data.projectInfo || data;
    if (
      !isProjectSummary(project) ||
      !hasDisplayableDetails(project) ||
      project.projectId !== projectId ||
      project.orgId !== orgId
    )
      throw new Error("Mismatched project");
    return project;
  }, [projectId, orgId]);
  const resource = useRead(load, JSON.stringify([orgId, projectId]));
  const project = resource.value;
  const members =
    Array.isArray(project?.joined_users) &&
    project.joined_users.every(isIdentifier)
      ? project.joined_users
      : null;
  const isMember = members?.some((id) => String(id) === profile.id);

  // Retain the existing leave action; the membership refresh belongs to #12.
  const handleLeave = async () => {
    const confirm = await Swal.fire({
      icon: "warning",
      title: "Leave Project?",
      text: "Are you sure you want to leave this project?",
      showCancelButton: true,
      confirmButtonText: "Yes, leave",
      confirmButtonColor: "#BF5700",
    });
    if (!confirm.isConfirmed) return;
    try {
      const res = await projectsApi.leaveProject({
        orgId,
        projectId,
        userId: profile.id,
        userName: profile.name || undefined,
      });
      const data = await res.json();
      if (!res.ok) {
        await Swal.fire({
          icon: "error",
          title: "Error",
          text: data.errorMessage || data.error || "Could not leave project",
        });
        return;
      }
      await Swal.fire({
        icon: "success",
        title: "Left Project",
        text: "You have left the project.",
        timer: 1500,
        showConfirmButton: false,
      });
      navigate("/projects");
    } catch {
      await Swal.fire({
        icon: "error",
        title: "Connection Error",
        text: "Could not reach server.",
      });
    }
  };

  const isCreator = project?.creatorId && String(project.creatorId) === profile.id;

  const handleDelete = async () => {
    const confirm = await Swal.fire({
      icon: "warning",
      title: "Delete Project?",
      text: "This will permanently delete the project and release all hardware reservations. This cannot be undone.",
      showCancelButton: true,
      confirmButtonText: "Yes, delete",
      confirmButtonColor: "#d33",
    });
    if (!confirm.isConfirmed) return;
    try {
      const res = await projectsApi.deleteProject({
        orgId,
        projectId,
        userId: profile.id,
      });
      const data = await res.json();
      if (!res.ok) {
        await Swal.fire({
          icon: "error",
          title: "Error",
          text: data.errorMessage || data.error || "Could not delete project",
        });
        return;
      }
      await Swal.fire({
        icon: "success",
        title: "Project Deleted",
        text: "The project has been deleted.",
        timer: 1500,
        showConfirmButton: false,
      });
      navigate("/projects");
    } catch {
      await Swal.fire({
        icon: "error",
        title: "Connection Error",
        text: "Could not reach server.",
      });
    }
  };

  if (resource.status === "loading")
    return (
      <WorkspaceState headingLevel={1} title="Loading project…" loading>
        Getting the latest project details.
      </WorkspaceState>
    );
  if (resource.status === "error")
    return (
      <WorkspaceState
        headingLevel={1}
        title="Project unavailable"
        action={
          <button className="workspace-button" onClick={resource.retry}>
            Try again
          </button>
        }
      >
        We couldn’t load this project. Try again or return to projects.
      </WorkspaceState>
    );
  if (!project)
    return (
      <WorkspaceState headingLevel={1} title="Project not found">
        Check the project ID and agency, or return to the project list.
      </WorkspaceState>
    );
  if (!members)
    return (
      <WorkspaceState
        headingLevel={1}
        title="Membership unavailable"
        action={
          <button className="workspace-button" onClick={resource.retry}>
            Try again
          </button>
        }
      >
        We couldn’t confirm your membership. Project details will be available
        once membership is confirmed.
      </WorkspaceState>
    );
  if (!isMember)
    return (
      <WorkspaceState
        headingLevel={1}
        title="Membership required"
        action={
          <Link className="workspace-button" to="/joinproject">
            Join a project
          </Link>
        }
      >
        You are not a member of this project. Join it through your agency to
        view its details.
      </WorkspaceState>
    );

  return (
    <>
      <div className="workspace-page-heading">
        <div>
          <p className="workspace-eyebrow">
            {agencyNames[orgId]}
          </p>
          <h1>{project.projectName}</h1>
          <p>Project details and shared resources, in one place.</p>
        </div>
        <span className="workspace-member-badge">You’re a member</span>
      </div>
      <div className="workspace-detail-grid">
        <section className="workspace-panel">
          <h2>Project overview</h2>
          <p className="workspace-description">
            {project.projectDesc || "No description provided."}
          </p>
          <dl className="workspace-facts">
            <div>
              <dt>Agency</dt>
              <dd>
                {agencyNames[orgId]} ({orgId})
              </dd>
            </div>
            <div>
              <dt>Created by</dt>
              <dd>{String(project.creatorId) === profile.id ? profile.name : project.creatorId ?? "Not provided"}</dd>
            </div>
            <div>
              <dt>Project budget</dt>
              <dd>
                {typeof project.budget === "number" &&
                Number.isFinite(project.budget)
                  ? new Intl.NumberFormat("en-US", {
                      style: "currency",
                      currency: "USD",
                      minimumFractionDigits: 0,
                      maximumFractionDigits: 2,
                    }).format(project.budget)
                  : "Not provided"}
              </dd>
            </div>
          </dl>
        </section>
        <section className="workspace-panel">
          <h2>
            Members <span className="workspace-count">{members.length}</span>
          </h2>
          <p className="workspace-muted">
            Project members are listed by user ID.
          </p>
          <ul className="workspace-members">
            {members.map((id) => {
              const isYou = String(id) === profile.id;
              return (
                <li key={id}>
                  <span className="workspace-avatar" aria-hidden="true">
                    {isYou ? profile.name.slice(0, 1).toUpperCase() : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <circle cx="12" cy="8" r="4" /><path d="M4 21v-1a6 6 0 0 1 12 0v1" />
                      </svg>
                    )}
                  </span>
                  <span>{isYou ? profile.name : `Member`}</span>
                  {isYou && (
                    <span className="workspace-muted">You</span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
        <ProjectEquipment project={project} />
      </div>
      <div className="workspace-detail-footer">
        <Link to={back} className="workspace-text-link">
          Back to projects
        </Link>
        <div style={{ display: "flex", gap: "8px" }}>
          {isCreator && (
            <button className="workspace-button secondary" style={{ color: "#d33", borderColor: "#d33" }} onClick={handleDelete}>
              Delete project
            </button>
          )}
          <button className="workspace-button secondary" onClick={handleLeave}>
            Leave project
          </button>
        </div>
      </div>
    </>
  );
}

export default function ProjectDetail() {
  const { projectId } = useParams();
  const [params] = useSearchParams();
  const location = useLocation();
  const profile = useWorkspace();
  const agency = profile.value?.agencyCode;
  // Legacy bare deep links use known account context, never an invented AUS.
  const orgId = params.has("orgId") ? params.get("orgId") : agency;
  const proposedBack = location.state?.returnTo;
  const back =
    typeof proposedBack === "string" &&
    (proposedBack === "/projects" || proposedBack.startsWith("/projects?"))
      ? proposedBack
      : "/projects";
  return (
    <main className="workspace-page">
      <Link className="workspace-back" to={back}>
        ← Back to projects
      </Link>
      {profile.status === "loading" ? (
        <WorkspaceState headingLevel={1} title="Loading workspace…" loading>
          Checking your account and agency.
        </WorkspaceState>
      ) : profile.status === "error" ? (
        <WorkspaceState
          headingLevel={1}
          title="Workspace unavailable"
          action={
            <button className="workspace-button" onClick={profile.retry}>
              Try again
            </button>
          }
        >
          We couldn’t verify your account.
        </WorkspaceState>
      ) : !agency ? (
        <WorkspaceState
          headingLevel={1}
          title="Agency unavailable"
          action={
            <button className="workspace-button" onClick={profile.retry}>
              Check again
            </button>
          }
        >
          Confirm your account’s agency with your team before opening a project.
        </WorkspaceState>
      ) : !Object.hasOwn(agencyNames, orgId) ? (
        <WorkspaceState headingLevel={1} title="Agency unavailable">
          This project link has no supported agency. Open the project from your
          agency’s list.
        </WorkspaceState>
      ) : orgId !== agency ? (
        <WorkspaceState headingLevel={1} title="Project outside your agency">
          Open a project from your own agency’s list.
        </WorkspaceState>
      ) : (
        <ProjectRecord
          key={JSON.stringify([orgId, projectId])}
          orgId={orgId}
          projectId={projectId}
          profile={profile.value}
          back={back}
        />
      )}
    </main>
  );
}
