import {
  AgentCard,
  CaseTable,
  LabelCatalog,
  SectionPager,
  TRAIL_AGENTS,
  TRAIL_MECHANICAL_CASES,
  TRAIL_MECHANISM_CATALOG,
  TRAIL_STEP_CASES,
} from './shared'

export function MaintainerTrail() {
  return (
    <section className="maintainer-page">
      <section className="maintainer-section maintainer-layer">
        <p className="maintainer-layer-label">Layer 4</p>
        <h1 id="trail-verification">Trail verification</h1>
        <p className="maintainer-lede">
          Per flow: does this ordered story still fire at these{' '}
          <em>file:line</em> seams? Each step carries its own <em>mechanism</em>;
          the graph edge for that step is derived. Not process membership — a
          chosen narrative. Cross-step evidence is weaker than construct checks.
          Mechanical site integrity (file present, line in range) is checked on
          create/update and stored on the model; the <em>audit</em> verifies
          each step’s call site, site construct, and target construct.
        </p>

        <h2 className="maintainer-subhead" id="step-mechanisms">
          Step mechanisms
        </h2>
        <p className="maintainer-lede">
          Closed vocabulary on each trail step. The step’s{' '}
          <em>file:line</em> should be the concrete site of that runtime seam
          for this flow. <em>calls</em> means the <em>from</em> component houses
          that site; when the evidence lives in a helper or child component, the
          honest mechanism is <em>uses</em> (a logical dependency) and the site
          symbol reads as <em>via</em>, not as the caller. A built <em>calls</em>{' '}
          step must carry a resolved <em>site</em> construct (the enclosing
          caller declaration) with its full span — cross-field validation
          enforces this at create/update. A step that is proposed for addition
          (its <em>status</em> is <em>proposed-add</em>, or either end is a{' '}
          <em>proposed-add</em> component) has no caller frame yet, so it is
          exempt and the audit skips it. A step may
          also carry a <em>target</em> construct (the callee), with its own
          span; those are the verifiable frames the code view expands to. The
          code drawer shows the call stack at the selected step — <em>calls</em>
          steps are frames, while <em>uses</em> and data/event seams are
          annotations on the nearest frame, never frames of their own.
        </p>
        <LabelCatalog entries={TRAIL_MECHANISM_CATALOG} />

        <h2 className="maintainer-subhead" id="trail-mechanical-checks">
          Mechanical checks
        </h2>
        <p className="maintainer-lede">
          Site and endpoint integrity, checked when a model is created or
          updated — independent of mechanism. Text affinity
          (substring token match) is not part of this catalogue; whether the
          site is the right seam for the story belongs with the agent.
        </p>
        <CaseTable cases={TRAIL_MECHANICAL_CASES} />

        <h2 className="maintainer-subhead" id="trail-step-checks">
          Step call sites
        </h2>
        <p className="maintainer-lede">
          Audit checks: whether each step’s call actually fires where it claims,
          verified by a captured span (on the step or through an accepted{' '}
          <em>callSite</em> augmentation) rather than by substring match, plus
          whether every component takes part in a trail.
        </p>
        <CaseTable cases={TRAIL_STEP_CASES} />

        <h2 className="maintainer-subhead" id="trail-agents">
          Trail agent
        </h2>
        <div className="maintainer-agents">
          {TRAIL_AGENTS.map((agent) => (
            <AgentCard key={`trail-${agent.id}`} agent={agent} />
          ))}
        </div>

        <h2 className="maintainer-subhead" id="how-to-inspect">
          How to inspect
        </h2>
        <p className="maintainer-lede">
          Read findings with <em>subsystem-model audit &lt;id&gt;</em>, which
          runs the shared audit engine against your local checkout and Graphify
          cache, with no Studio needed (Studio's audit uses the same engine).
          A missing checkout or cache shows up as a finding in the report
          instead of stopping the command. Step findings carry{' '}
          <em>trailId</em> and <em>step</em>; mechanical site checks also run on
          create/update and write <em>verification</em> on the stored model.
        </p>
      </section>

      <SectionPager sectionId="trail" />
    </section>
  )
}
