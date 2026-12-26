// The external viewers of a run's two model files. The atlas does not draw them: a button opens the fitted SBML in
// sbml4humans and the PEtab problem in petab.de, which fetch the file themselves from the published site. So a link
// exists only for an absolute https URL.
import type { RunEntry } from '../data/types'

const viewerUrl = (prefix: string, fileUrl: string): string | null =>
  fileUrl.startsWith('https://') ? prefix + encodeURIComponent(fileUrl) : null

export const sbml4humansUrl = (modelUrl: string) => viewerUrl('https://sbml4humans.de/#/report?url=', modelUrl)

export const petabUrl = (problemUrl: string) => viewerUrl('https://petab.de/?url=', problemUrl)

export interface ViewerButton {
  id: 'sbml4humans' | 'petab'
  label: string
  /** null off the published site: the button is shown disabled */
  url: string | null
}

/** One button for each file the run has (PEtab v2 when it has it, else v1); `absolute` turns a snapshot path into its URL. */
export function viewerButtons(run: RunEntry, absolute: (path: string) => string): ViewerButton[] {
  const buttons: ViewerButton[] = []
  if (run.model) buttons.push({ id: 'sbml4humans', label: 'Fitted SBML in sbml4humans', url: sbml4humansUrl(absolute(run.model)) })
  const problem = run.petab_v2 ?? run.petab_v1
  if (problem) buttons.push({ id: 'petab', label: 'PEtab problem in petab.de', url: petabUrl(absolute(problem)) })
  return buttons
}
