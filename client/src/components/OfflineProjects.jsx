import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useRead } from '../hooks/useRead';
import { savedProjects } from '../services/offline';
import { projectPath } from '../projectContext';
import ProjectEquipment from './ProjectEquipment';

// Browse only Projects snapshots; a failed Users profile is never reconstructed.
export default function OfflineProjects({ orgId, projectId }) {
  const load = useCallback(() => savedProjects(), []);
  const resource = useRead(load, 'saved-projects');
  const projects = resource.value || [];
  const project = projects.find((item) => item.orgId === orgId && item.projectId === projectId);
  if (!projects.length) return null;
  return <section className="workspace-panel">
    <h2>{project ? project.projectName : 'Saved projects on this device'}</h2>
    <p>Account verification is unavailable. These are previously loaded project snapshots from this session. Login and account features require an internet connection.</p>
    {project ? <>
      <p>{project.projectDesc || 'No saved description.'}</p>
      <p>Agency: {project.orgId} · Project {project.projectId}</p>
      <ProjectEquipment project={project} />
    </> : <ul>{projects.map((item) => <li key={JSON.stringify([item.orgId, item.projectId])}>
      <Link to={projectPath(item)}>{item.projectName} · {item.orgId}</Link>
      {' · '}<Link to={projectPath(item, '/resources')}>Manage equipment</Link>
    </li>)}</ul>}
  </section>;
}
