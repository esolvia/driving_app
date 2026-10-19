import { useEffect, useState, type MouseEvent } from 'react';

const BACKUP_FILE = 'shotgun-navigator-full-backup-2026-08-21.tar.gz';
const BACKUP_STREAM_FILE = 'backup-download-stream';
const BACKUP_SIZE = '1.4 GB';

function App() {
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadStarted, setDownloadStarted] = useState(false);
  const [streamReady, setStreamReady] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const streamUrl = `${import.meta.env.BASE_URL}${BACKUP_STREAM_FILE}`;

  useEffect(() => {
    let cancelled = false;

    if (!('serviceWorker' in navigator)) {
      setDownloadError(
        'This browser cannot stream the backup in resumable pieces. Use a current Chrome, Edge, or Firefox browser.',
      );
      return () => {
        cancelled = true;
      };
    }

    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}backup-download-worker.js`, {
        scope: import.meta.env.BASE_URL,
      })
      .then(() => navigator.serviceWorker.ready)
      .then(() => {
        if (!cancelled) setStreamReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setDownloadError(
            'The resumable download service could not start. Refresh this page and try again.',
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  function handleDownload(event: MouseEvent<HTMLAnchorElement>) {
    if (isDownloading) {
      event.preventDefault();
      return;
    }

    if (!streamReady) {
      event.preventDefault();
      setDownloadError(
        'The resumable download is still preparing. Refresh this page and try again.',
      );
      return;
    }

    setDownloadError(null);
    setDownloadStarted(true);
    setIsDownloading(true);
  }

  return (
    <main className="page-shell">
      <section className="backup-card" aria-labelledby="page-title">
        <div className="eyebrow">
          <span className="eyebrow-dot" aria-hidden="true" />
          Backup ready
        </div>

        <h1 id="page-title">Shotgun Navigator</h1>
        <p className="lede">
          Download a complete copy of the workspace and its development data.
        </p>

        <div className="file-row">
          <div className="file-icon" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <div className="file-details">
            <strong>{BACKUP_FILE}</strong>
            <span>{BACKUP_SIZE} · gzip archive</span>
          </div>
        </div>

        <p className="download-status is-visible">
          Download the 15 verified parts below. These are ordinary browser
          links; no file picker, popup, or special browser feature is required.
        </p>

        <div className="parts-grid">
          {Array.from({ length: 15 }, (_, index) => {
            const partName = `part-${String(index).padStart(2, '0')}`;
            return (
              <a
                className="part-link"
                href={`${import.meta.env.BASE_URL}${partName}`}
                download={`${BACKUP_FILE}.${partName}`}
                key={partName}
              >
                <span>
                  Part {String(index + 1).padStart(2, '0')}
                  <small>{index === 14 ? '30 MB' : '100 MB'}</small>
                </span>
                <strong aria-hidden="true">↓</strong>
              </a>
            );
          })}
        </div>

        <div className="reassembly-note">
          <h2>Reassemble after downloading</h2>
          <p>Put all 15 parts in one folder, then run:</p>
          <pre>
            <code>cat part-* &gt; {BACKUP_FILE}</code>
          </pre>
          <p className="windows-command">Windows Command Prompt:</p>
          <pre>
            <code>
              copy /b part-00+part-01+part-02+part-03+part-04+part-05+part-06+part-07+part-08+part-09+part-10+part-11+part-12+part-13+part-14{' '}
              {BACKUP_FILE}
            </code>
          </pre>
        </div>

        <div className="included">
          <h2>Included</h2>
          <ul>
            <li>All artifacts, source files, assets, and platform configuration</li>
            <li>Git history, dependencies, caches, and generated files</li>
            <li>Development PostgreSQL schema and data dump</li>
          </ul>
        </div>

        <p className="security-note">
          Secret values and live external-provider credentials are intentionally
          excluded. Restore notes and the safe environment manifest are inside
          the archive.
        </p>
      </section>
    </main>
  );
}

export default App;