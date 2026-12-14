import type { ReactNode } from 'react';
import type { StudioRoute } from '../../lib/studio-router';
import { StudioTopBar } from './StudioTopBar';
import styles from './StudioShell.module.css';

export function StudioShell({
  activeRoute,
  username,
  onNavigate,
  onLogout,
  children,
}: {
  activeRoute: StudioRoute;
  username: string;
  onNavigate: (route: StudioRoute) => void;
  onLogout: () => void;
  children: ReactNode;
}) {
  return (
    <div className={styles.shell}>
      <StudioTopBar
        activeRoute={activeRoute}
        username={username}
        onNavigate={onNavigate}
        onLogout={onLogout}
      />
      <div className={styles.body}>{children}</div>
    </div>
  );
}
