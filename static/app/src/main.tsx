import '@atlaskit/css-reset';
import './styles.css';
import { view } from '@forge/bridge';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Panel } from './Panel';

void view.theme.enable().catch(() => undefined);
const { extension } = await view.getContext();
createRoot(document.getElementById('root')!).render(extension?.type === 'jira:issueContext' ? <Panel /> : <App />);
