import {
  AgentCard,
  CaseTable,
  CONSTRUCT_DECLARATION_CASES,
  SYMBOL_CASES,
  MAINTENANCE_AGENTS,
  SectionPager,
  SOURCE_CASES,
} from './shared'

export function MaintainerConstruct() {
  return (
    <section className="maintainer-page">
      <section className="maintainer-section maintainer-layer">
        <p className="maintainer-layer-label">Layer 1</p>
        <h1 id="construct-verification">Construct verification</h1>

        <h2 className="maintainer-subhead" id="source-checks">
          Source checks
        </h2>
        <p className="maintainer-lede">
          Ensures each construct’s defining file path exists in the repo.
        </p>
        <CaseTable cases={SOURCE_CASES} />

        <h2 className="maintainer-subhead" id="symbol-checks">
          Symbol checks
        </h2>
        <p className="maintainer-lede">
          Each construct’s file is parsed to check that the symbol is declared
          there, where, as what kind, and with what signature. When Remediation is Apply, the audit finding carries a{' '}
          <em>fix</em> and the modal offers one-click Apply.
        </p>
        <CaseTable cases={SYMBOL_CASES} />

        <h2 className="maintainer-subhead" id="declaration-checks">
          Declaration &amp; identity checks
        </h2>
        <p className="maintainer-lede">
          After the construct resolves, the declaration itself is checked for
          completeness (a store’s declared value type) and for claims that point
          at installed artifacts rather than repo source. Both are gaps the
          construct-verifier fills from source.
        </p>
        <CaseTable cases={CONSTRUCT_DECLARATION_CASES} />

        <h2 className="maintainer-subhead" id="construct-agents">
          Construct agents
        </h2>
        <p className="maintainer-lede">
          Construct layer only. One list action; the host re-audits and picks
          the agent.           Construct issues win over construct unconfirmed claims — and over
          topology — so containment retargets run against a stable component set.
          Agents propose; you confirm.
        </p>
        <div className="maintainer-agents">
          {MAINTENANCE_AGENTS.map((agent) => (
            <AgentCard key={agent.id} agent={agent} />
          ))}
        </div>
      </section>

      <SectionPager sectionId="construct" />
    </section>
  )
}
