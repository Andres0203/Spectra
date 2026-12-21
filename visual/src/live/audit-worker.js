import { summarizePcmAudit } from './pcm-audit.js';

self.onmessage = ({ data }) => {
  try { postMessage({ result: summarizePcmAudit(data) }); }
  catch (error) { postMessage({ message: error.message }); }
};
