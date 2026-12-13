import { Link } from 'react-router-dom'
import { SectionPager, VERDICTS } from './shared'

export function MaintainerReference() {
  return (
    <section className="maintainer-page">
      <header className="maintainer-header">
        <h1>Reference</h1>
        <p>
          Shared vocabulary for the Author → Audit → Verdict → Maintain loop
          across construct, static topology, dynamic topology, and trail.
        </p>
      </header>

      <section className="maintainer-section">
        <p className="maintainer-layer-label">Reference</p>
        <h2 id="the-loop">The loop</h2>
        <ol className="maintainer-loop">
          <li>
            <strong>Author</strong>
            <span>
              A model claims constructs (nodes), static topology (package /{' '}
              <em>module</em> containment), dynamic topology (<em>process</em>),
              and trails (ordered steps with file:line sites). A component or
              step may carry a <em>status</em>: absent means built;{' '}
              <em>proposed-add</em> is planned work the audit skips until it
              lands, while <em>proposed-change</em> and{' '}
              <em>proposed-remove</em> mark built claims that stay verified.
            </span>
          </li>
          <li>
            <strong>Audit</strong>
            <span>
              Four layers: construct → static topology → dynamic topology →
              trail. Construct, module, process-membership, container-verification,
              and trail step call-site checks run today in the shared audit
              engine in <em>@principal-ai/subsystems-core</em>, which both Studio
              and <em>subsystem-model audit</em> use. Package-layer soft checks
              are next.
            </span>
          </li>
          <li>
            <strong>Verdict</strong>
            <span>
              Unverified → verification failed → partially verified → fully
              verified, with a per-lane tally so each of the four layers reports
              its own status.
            </span>
          </li>
          <li>
            <strong>Maintain</strong>
            <span>
              Construct: <em>construct-fixer</em> / <em>construct-verifier</em>;
              static topology: <em>package-module-fixer</em> /{' '}
              <em>package-module-verifier</em>; dynamic topology:{' '}
              <em>runtime-topology-verifier</em> / <em>container-verifier</em>;
              trail: <em>trail-verifier</em>.
            </span>
          </li>
        </ol>
      </section>

      <section className="maintainer-section">
        <h2 id="verdicts">Verdicts</h2>
        <p className="maintainer-lede">
          From not checked yet to fully confirmed. Only the three audited states
          mean checks actually ran — <em>unverified</em> means no verification
          has happened. The verdict is model-level; a per-lane tally reports each
          of the four layers separately.
        </p>
        <ul className="maintainer-verdicts">
          {VERDICTS.map((v) => (
            <li
              key={v.id}
              className={`maintainer-verdict maintainer-verdict--${v.id}`}
            >
              <span className="maintainer-verdict-label">{v.label}</span>
              <p>{v.meaning}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="maintainer-section">
        <h2 id="issue-vs-unconfirmed">Issue vs unconfirmed</h2>
        <div className="maintainer-split">
          <div>
            <h3>Issue</h3>
            <p>
              A check failed. The model claim disagrees with what we can see in
              source or in the graphify cache. Counts toward{' '}
              <em>verification failed</em>. Studio Maintain runs a{' '}
              <strong>fixer</strong> (<em>construct-fixer</em>,{' '}
              <em>package-module-fixer</em>) — except trail-step errors, which
              go to <em>trail-verifier</em>.
            </p>
          </div>
          <div>
            <h3>Unconfirmed</h3>
            <p>
              Nothing failed, but we could not fully confirm a claim. Counts
              toward <em>partially verified</em>. Studio Maintain runs a{' '}
              <strong>verifier</strong> (<em>construct-verifier</em>,{' '}
              <em>package-module-verifier</em>,{' '}
              <em>runtime-topology-verifier</em>, <em>container-verifier</em>,{' '}
              <em>trail-verifier</em>) — judgment proposals, not automatic
              rewrites.
            </p>
          </div>
        </div>
      </section>

      <p className="maintainer-next">
        <Link to="/start">Try it</Link>
        {' · '}
        <Link to="/about">Mission</Link>
      </p>

      <SectionPager sectionId="reference" />
    </section>
  )
}
