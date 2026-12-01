<script lang="ts">
	import { EDIT_LIMITS } from '#lib/content/edit.js';
	import { m } from '#lib/paraglide/messages.js';
	import { FIELD, HINT, LABEL } from './field.js';

	/**
	 * Skills to tick, grouped by category (project technologies, experience skills), then
	 * the version of each ticked one: "Symfony" + "7" shows "Symfony 7" with the project,
	 * while the CV skills table groups the versions under "Symfony".
	 */
	interface Props {
		legend: string;
		skills: { id: number; name: string; category: string }[];
		selected: number[];
		/** By skill id; empty: no version */
		versions: Record<number, string>;
	}

	let { legend, skills, selected = $bindable(), versions = $bindable() }: Props = $props();
	const uid = $props.id();

	// Skills by category, in the catalog order
	const groups = $derived.by(() => {
		const byCategory = new Map<string, { id: number; name: string }[]>();
		for (const skill of skills) byCategory.set(skill.category, [...(byCategory.get(skill.category) ?? []), skill]);
		return [...byCategory];
	});
	// Ticked skills, in the catalog order
	const chosen = $derived(skills.filter((skill) => selected.includes(skill.id)));
</script>

<fieldset class="m-0 flex flex-col gap-3 border-0 p-0">
	<legend class="pb-2 {LABEL}">{legend}</legend>
	{#each groups as [category, group] (category)}
		<div class="flex flex-col gap-2">
			<span class="font-mono text-xs text-fg-subtle uppercase">{category}</span>
			<div class="flex flex-wrap gap-2">
				{#each group as skill (skill.id)}
					<!-- relative: keeps the hidden checkbox inside the chip, or focusing it scrolls the dialog -->
					<label
						class="relative cursor-pointer border border-chip-border px-2.5 py-1.5 font-mono text-xs has-checked:border-inverse has-checked:bg-inverse has-checked:text-inverse-fg has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
					>
						<input type="checkbox" value={skill.id} bind:group={selected} class="sr-only" />
						{skill.name}
					</label>
				{/each}
			</div>
		</div>
	{/each}

	{#if chosen.length > 0}
		<div class="flex flex-col gap-2 border-t border-border pt-3">
			<span class={LABEL}>{m.edit_skill_versions()} <span class={HINT}>{m.edit_skill_versions_hint()}</span></span>
			<!-- One row per ticked skill: its name, then its version (FIELD fills its grid cell) -->
			<div class="grid max-w-md items-center gap-x-3 gap-y-1.5" style:grid-template-columns="minmax(0, 1fr) 8rem">
				{#each chosen as skill (skill.id)}
					<label for="{uid}-{skill.id}" class="truncate text-right font-mono text-xs" title={skill.name}>{skill.name}</label>
					<input
						id="{uid}-{skill.id}"
						type="text"
						maxlength={EDIT_LIMITS.skillVersion}
						placeholder="—"
						bind:value={versions[skill.id]}
						class="{FIELD} min-h-9 px-2 text-sm"
					/>
				{/each}
			</div>
		</div>
	{/if}
</fieldset>
