import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('root 요소를 찾을 수 없어요.');

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>
);
