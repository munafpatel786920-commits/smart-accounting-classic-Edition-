import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {initAutoFullscreen} from './utils/keyboard';

initAutoFullscreen();
createRoot(document.getElementById('root')!).render(<App />);
