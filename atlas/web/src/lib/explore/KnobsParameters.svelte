<script lang="ts">
  // The Parameters tab: every row of the run's parameters table (knobs.json parameters, knobrows.ts parameterGroups)
  // by layer, in the knob rows: a slider over the parameter's bounds, ◆ at its fitted value, the profile band where the
  // run has one. A parameter the model cannot change here is disabled and says why.
  import type { Knobs } from '../engine/types'
  import KnobRows from './KnobRows.svelte'
  import { editParameter, parameterGroups } from './knobrows'
  import type { Scenario } from './scenario'

  let { knobs, scenario, name, disabled = null, onscenario }: {
    knobs: Knobs
    scenario: Scenario
    name: (id: string) => string
    disabled?: string | null
    onscenario: (next: Scenario, commit: boolean) => void
  } = $props()

  const groups = $derived(parameterGroups(knobs, scenario, name))
</script>

<KnobRows
  {groups} label="parameters" {disabled}
  hint="fitted value · shaded: the profile interval · a slider is logarithmic where its bounds are a decade or more apart"
  onedit={(id, v, commit) => onscenario(editParameter(scenario, knobs, id, Number(v)), commit)}
/>
