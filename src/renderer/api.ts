import type { Bridge } from '../shared/ipc'
declare global { interface Window { egomemo: Bridge } }
export const api = window.egomemo
