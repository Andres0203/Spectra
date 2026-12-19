export const limits = { segments: 128, events: 4096, levels: 4096, intervals: 2048, tests: 1024 };
export const architecture = 'ARCH-WEB';
export const criteria = Array.from({ length: 28 }, (_, index) => 'CA-A' + String(index + 1).padStart(2, '0'));
export const statuses = ['PASS', 'FAIL', 'INCONCLUSO', 'BLOQUEADO'];
export const limitations = [
  'La frecuencia ADC y la transparencia acústica no son observables por estas API.',
  'Una diferencia pista/contexto es compatible con remuestreo. Su ausencia no lo descarta.',
  'Frames y tiempo DSP pueden compartir reloj. La prueba de frecuencia sintética comparte el reloj del contexto.',
  'La continuidad Web Audio no demuestra continuidad anterior a Web Audio.',
  'Cambios de visibilidad durante captura se tratan como sospecha y cierran el segmento.',
  'La interrupción observada o el cierre sin informe final invalidan conservadoramente el segmento completo.',
  'La prueba digital es independiente de la evidencia física en Safari y PWA instalada.',
];

export class Result {
  constructor({ sessionId, software, environment, now = () => performance.now(),
    utc = () => new Date().toISOString() }) {
    this.now = now;
    this.utc = utc;
    this.origin = now();
    this.data = {
      schemaVersion: '0.1.0', architecture, sessionId, protocol: ['LAB-01', 'LAB-02'],
      software, environment, captureSource: { kind: 'microphone', evidence: 'physical' },
      configuration: { segments: [] },
      processing: { channelPolicy: 'first-observed-channel', amplitudeReference: 1,
        requestedWindowSeconds: 0.1, requestedSummarySeconds: 1, maximumWaveformHz: 30 },
      timing: { startedUtc: utc(), segments: [] },
      integrity: { segments: [], invalidIntervals: [], truncated: {} },
      levels: [], events: [], testResults: [], limitations: [...limitations],
      platformDiagnostics: { webAudio: { segments: [] } },
    };
  }

  append(name, list, entry) {
    if (list.length < limits[name]) list.push(entry);
    else this.drop(name);
  }

  drop(name) {
    const truncated = this.data.integrity.truncated;
    truncated[name] = (truncated[name] ?? 0) + 1;
  }

  event(segmentId, type, details, severity = 'info') {
    this.append('events', this.data.events, {
      sessionId: this.data.sessionId, segmentId, dateUtc: this.utc(),
      monotonicMs: this.now() - this.origin, type, severity, details,
    });
  }

  segment() {
    if (this.data.integrity.segments.length >= limits.segments) {
      this.drop('segments');
      return null;
    }
    const segmentId = 'S' + (this.data.integrity.segments.length + 1);
    this.data.integrity.segments.push({ segmentId, state: 'unknown' });
    return segmentId;
  }

  report(segmentId, data, receivedMs, transport, compromised) {
    const segment = this.data.integrity.segments.find(row => row.segmentId === segmentId);
    const { latest, summaries, intervals, final, frequencyHz, currentFrame, contextTimeSeconds, ...counts } = data;
    const prior = this.data.platformDiagnostics.webAudio.segments.find(row => row.segmentId === segmentId);
    if (data.gaps > (segment.gaps ?? 0)) this.event(segmentId, 'dsp-discontinuity', { count: data.gaps }, 'warning');
    if (data.emptyBlocks > (segment.emptyBlocks ?? 0)) this.event(segmentId, 'empty-input', { count: data.emptyBlocks }, 'warning');
    if (data.invalidObservations > (segment.invalidObservations ?? 0)) {
      this.event(segmentId, 'invalid-dsp', { count: data.invalidObservations }, 'warning');
    }
    if (transport.missingMessages > (segment.transport?.missingMessages ?? 0)) {
      this.event(segmentId, 'missing-messages', { count: transport.missingMessages }, 'warning');
    }
    if (data.dropped > (segment.dropped ?? 0)) this.event(segmentId, 'worklet-truncation', { count: data.dropped }, 'warning');
    const dspSpanSeconds = (data.endFrame - data.firstFrame) / data.rateHz;
    const first = prior?.firstCheckpoint ?? { currentFrame, contextTimeSeconds };
    const deltaFrames = currentFrame - first.currentFrame;
    const deltaTime = contextTimeSeconds - first.contextTimeSeconds;
    const clockErrorSeconds = deltaFrames > 0 ? deltaTime - deltaFrames / data.rateHz : null;
    Object.assign(segment, counts, {
      state: compromised ? 'invalid' : data.validFrames ? 'known' : 'unknown',
      observedValidFrames: data.validFrames,
      validFrames: compromised ? 0 : data.validFrames,
      validDurationSeconds: compromised ? 0 : data.validDurationSeconds, dspSpanSeconds,
      transport: {
        missingMessages: transport.missingMessages, duplicates: transport.duplicates,
        maxExcessDelayMs: transport.maxExcessDelayMs,
      },
    });
    const diagnostic = prior ?? { segmentId, firstCheckpoint: first };
    Object.assign(diagnostic, { currentFrame, contextTimeSeconds, receivedMonotonicMs: receivedMs - this.origin,
      clockErrorSeconds, workletRateHz: data.rateHz, windowFrames: Math.round(data.rateHz / 10),
      minimumReportIntervalFrames: Math.round(data.rateHz / 10), summaryFrames: data.rateHz });
    if (!prior) this.data.platformDiagnostics.webAudio.segments.push(diagnostic);
    for (const row of summaries) this.append('levels', this.data.levels, { segmentId, ...row });
    for (const row of intervals) this.append('intervals', this.data.integrity.invalidIntervals, { segmentId, ...row });
  }

  end(segmentId, end) {
    const { configuration, reason, final, compromised, elapsedMs, resources } = end;
    const segment = this.data.integrity.segments.find(row => row.segmentId === segmentId);
    const { requestedTrackHz, track, environment } = configuration;
    this.data.configuration.segments.push({ segmentId, requestedTrackHz: requestedTrackHz ?? null,
      reportedTrackHz: track?.settings.value?.sampleRate ?? null, environment: environment ?? null });
    const diagnostics = this.data.platformDiagnostics.webAudio.segments;
    const diagnostic = diagnostics.find(row => row.segmentId === segmentId);
    if (diagnostic) diagnostic.configuration = configuration;
    else diagnostics.push({ segmentId, configuration });
    this.data.timing.segments.push({ segmentId, elapsedMonotonicSeconds: elapsedMs === null ? null : elapsedMs / 1000 });
    Object.assign(segment, { reason, final, resources });
    if (compromised) {
      Object.assign(segment, { state: 'invalid', validFrames: 0, validDurationSeconds: 0 });
      for (const row of this.data.levels) {
        if (row.segmentId !== segmentId) continue;
        Object.assign(row, { state: 'invalid', rmsLinear: null, peakLinear: null, rmsDbfs: null, peakDbfs: null });
      }
      this.append('intervals', this.data.integrity.invalidIntervals, {
        segmentId, state: 'invalid', reason, startFrame: segment.firstFrame ?? null, endFrame: segment.endFrame ?? null,
        coversEntireSegment: true,
      });
    }
    this.event(segmentId, 'capture-stop', { reason, final, resources }, compromised ? 'warning' : 'info');
  }

  test({ criterion, status, evidence, segmentId = null, details = {} }) {
    this.append('tests', this.data.testResults, { criterion, status, evidence, segmentId,
      dateUtc: this.utc(), monotonicMs: this.now() - this.origin, details });
  }
}

export function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  // Keep user-entered text inert in spreadsheet applications.
  if (typeof value === 'string' && /^[\s]*[=+\-@]|^[\t\r\n]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

export function csvFiles(data) {
  const shared = ['sessionId', 'architecture', 'segmentId'];
  const tables = {
    metrics: [['startFrame', 'endFrame', 'frames', 'rateHz', 'state', 'rmsLinear', 'peakLinear', 'rmsDbfs', 'peakDbfs'],
      data.levels.map(row => ({ ...row, rateHz: data.integrity.segments.find(segment => segment.segmentId === row.segmentId)?.rateHz }))],
    events: [['dateUtc', 'monotonicMs', 'type', 'severity', 'details'], data.events],
    tests: [['dateUtc', 'monotonicMs', 'criterion', 'status', 'evidence', 'details'], data.testResults],
    intervals: [['startFrame', 'endFrame', 'state', 'reason', 'coversEntireSegment'], data.integrity.invalidIntervals],
    segments: [['configuration', 'timing', 'integrity', 'platformDiagnostics'], data.integrity.segments.map(row => ({
      segmentId: row.segmentId, integrity: row,
      configuration: data.configuration.segments.find(config => config.segmentId === row.segmentId),
      timing: data.timing.segments.find(timing => timing.segmentId === row.segmentId),
      platformDiagnostics: data.platformDiagnostics.webAudio.segments.find(diagnostic => diagnostic.segmentId === row.segmentId),
    }))],
    session: [['schemaVersion', 'protocol', 'software', 'environment', 'captureSource', 'processing', 'timing',
      'limitations', 'truncated'], [{ ...data, timing: { startedUtc: data.timing.startedUtc }, truncated: data.integrity.truncated }]],
  };
  return Object.fromEntries(Object.entries(tables).map(([name, [columns, rows]]) => {
    const header = [...shared, ...columns];
    return [name, [header.join(','), ...rows.map(row => header.map(key => csvCell(
      ({ sessionId: data.sessionId, architecture: data.architecture, ...row })[key])).join(','))].join('\r\n') + '\r\n'];
  }));
}
