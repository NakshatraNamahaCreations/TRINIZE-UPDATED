import { useNavigate } from 'react-router';
import { PageHead } from '../components/ui';
import { can, ME } from '../data/portal';
import { usePortal } from '../store/context';

/** an address that isn't a page here: said plainly, with a way back */
export function NotFound() {
  const nav = useNavigate();
  return (
    <>
      <PageHead crumb="Operator console" title="Page not found">
        There is no page at <code>{window.location.pathname}</code>. It may have been moved or removed.
      </PageHead>
      <button className="btn" onClick={() => nav('/')}>Go to the Command centre</button>
    </>
  );
}

/** a page outside the signed-in person's role: said plainly, with who can change it */
export function NoAccess({ section, children }) {
  const nav = useNavigate();
  usePortal(); // re-render once the bootstrap has filled in ME
  if (can(section)) return children;
  const name = ME.allSections.find(s => s.key === section)?.name ?? 'This page';
  return (
    <>
      <PageHead crumb="Operator console" title="Not part of your role">
        {name} isn’t one of the modules your role ({ME.role}) holds. A super admin can add it for you on the Team page.
      </PageHead>
      <button className="btn" onClick={() => nav('/')}>Go to the Command centre</button>
    </>
  );
}
