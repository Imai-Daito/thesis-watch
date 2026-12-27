import { appendFile, readFile } from 'node:fs/promises';

const providerUrl = 'https://api.openai.com/v1/responses';
const modePath = process.env.THESIS_MOCK_PROVIDER_MODE_FILE;
const callLog = process.env.THESIS_MOCK_PROVIDER_CALL_LOG;
const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
AbortSignal.timeout = () => nativeTimeout(25);

const nativeFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init = {}) => {
  if (String(input) !== providerUrl) return nativeFetch(input, init);
  const request = JSON.parse(String(init.body || '{}'));
  if (callLog) await appendFile(callLog, `${JSON.stringify(request)}\n`, 'utf8');
  const mode = modePath ? (await readFile(modePath, 'utf8')).trim() : 'live';
  if (mode === 'timeout') {
    return new Promise((_resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Mock response was unexpectedly not aborted.')), 250);
      init.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(init.signal.reason || new DOMException('Timed out.', 'TimeoutError'));
      }, { once: true });
    });
  }

  const inputData = JSON.parse(request.input);
  const ids = inputData.passages.map((passage) => passage.id);
  const supportId = ids.find((id) => id === 'orders-flat');
  const counterId = ids.find((id) => id === 'incentives-up');
  const result = {
    metricEvidenceStance: 'insufficient',
    reasonEvidenceStance: 'mixed',
    metricSupportEvidenceIds: [],
    metricCounterEvidenceIds: [],
    reasonSupportEvidenceIds: supportId ? [supportId] : [],
    reasonCounterEvidenceIds: counterId ? [counterId] : [],
    interpretation: `Mock score check: ${inputData.calculatedFacts.actual}.`,
    reasonAssessment: 'The supplied excerpts support parts of the rationale and challenge the incentive premise.',
    limitations: ['The supplied excerpts do not establish causation.'],
    followUp: 'Check prices, incentives, and margin in the next filing.'
  };
  if (mode === 'forged') result.reasonCounterEvidenceIds = ['forged-evidence-id'];
  return new Response(JSON.stringify({ output_text: JSON.stringify(result) }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
};
