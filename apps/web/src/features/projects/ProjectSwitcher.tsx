import { useLocation, useNavigate } from 'react-router';
import { isHqSection, paths, type HqSection } from '@/app/paths';
import { hqInput } from '@/app/ui/styles';
import { useHqProject } from './HqProjectContext';

/** The section currently open, so switching projects keeps you on the same page. */
function currentSection(pathname: string): HqSection {
  const section = pathname.split('/')[4] ?? '';
  return isHqSection(section) ? section : 'overview';
}

/**
 * Plain name in V1 (one wedding, no picker). A dropdown appears only once the
 * account can read more than one project.
 */
export function ProjectSwitcher() {
  const { project, projects } = useHqProject();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  if (projects.length < 2) {
    return <span className="truncate font-medium">{project.name}</span>;
  }
  return (
    <select
      aria-label="Project"
      className={`${hqInput} w-auto max-w-64`}
      value={project.id}
      onChange={(e) => navigate(paths.hqProject(e.target.value, currentSection(pathname)))}
    >
      {projects.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}
