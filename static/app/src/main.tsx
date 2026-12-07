import '@atlaskit/css-reset';
import './styles.css';
import { view } from '@forge/bridge';
import { createRoot } from 'react-dom/client';
import { App } from './App';

void view.theme.enable().catch(() => undefined);
createRoot(document.getElementById('root')!).render(<App />);
