import { Navigate } from 'react-router';
import { paths } from '@/app/paths';
import { useHqProject } from './HqProjectContext';

/** /hq → the default project's overview. The provider already resolved get_default_project(). */
export function DefaultProjectRedirect() {
  const { projectId } = useHqProject();
  return <Navigate to={paths.hqProject(projectId)} replace />;
}
