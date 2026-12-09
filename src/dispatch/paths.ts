import path from 'node:path';
import { P } from '../paths.ts';

export const controlRoot = () => path.join(P.dataset, '.control');
export const stateFile = () => path.join(controlRoot(), 'state.json');
export const logDir = () => path.join(controlRoot(), 'logs');
export const logPath = (id: string) => path.join(logDir(), `${id}.log`);