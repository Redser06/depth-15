import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { CloudRoot } from './components/cloud/CloudRoot';
import { isCloudConfigured } from './lib/cloud/firebase';
import { useDepthStore } from './lib/store';
import './index.css';

/** Without a Firebase config the app runs as the single-device demo. */
const LocalDemo: React.FC = () => <App store={useDepthStore()} />;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{isCloudConfigured ? <CloudRoot /> : <LocalDemo />}</React.StrictMode>
);
