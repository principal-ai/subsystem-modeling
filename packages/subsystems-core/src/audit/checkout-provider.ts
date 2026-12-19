/**
 * What an audit needs from its host about repositories: where each one is
 * checked out, and whether it is there at all.
 *
 * The audit verifies a model from a parse of the checkout's own source. It
 * once also took a Graphify graph through this port; nothing reads one now.
 */

export interface AuditCheckoutModel {
  components: Array<{
    purl?: string
    construct?: string
  }>
}

export interface AuditCheckoutPurlReadiness {
  purl: string
  /** `ready`: a local checkout with a commit. `unavailable`: none to read. */
  status: 'ready' | 'unavailable'
  repoRoot?: string
}

export interface AuditCheckoutReadiness {
  /** Every repository is checked out, some are, or none is. */
  status: 'possible' | 'partial' | 'unavailable'
  purls: AuditCheckoutPurlReadiness[]
}

export interface AuditCheckoutProvider {
  /** Which of the model's repositories have a local checkout. */
  readiness(model: AuditCheckoutModel): Promise<AuditCheckoutReadiness>
  /** Resolve a repo PURL to a local checkout, when one is available. */
  resolveRepoRoot(purl: string): string | null
}
