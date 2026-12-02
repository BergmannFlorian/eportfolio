<script lang="ts">
	import type { PersonalProject } from '#lib/cv/types.js';
	import H3 from '../fonts/H3.svelte';

	/** One personal project, laid out like the experiences: type, name centered, then description, stack and link */
	let { project }: { project: PersonalProject } = $props();
</script>

<div class="w-full">
	<!-- Same width on both sides so the name is centered on the page -->
	<div class="grid grid-cols-[200px_1fr_200px] items-center gap-x-3 pb-2">
		<H3 style="bg-cv-dark text-cv-light px-2.5 whitespace-nowrap">{(project.kind ?? '').toUpperCase()}</H3>
		<H3 style="text-center">{project.name.toUpperCase()}</H3>
		<!-- Empty: keeps the name centered on the page -->
		<div></div>
	</div>
	<div class="flex flex-col gap-1 pr-5 pl-8">
		{#if project.description}
			<p class="m-0">{project.description}</p>
		{/if}
		<!-- Key points ticked in the project editor, like the tasks of the experiences -->
		{#if project.highlights.length > 0}
			<ul class="m-0 list-disc pl-4">
				{#each project.highlights as highlight, h (h)}
					<li>{highlight}</li>
				{/each}
			</ul>
		{/if}
		{#if project.skills.length > 0}
			<p class="m-0 text-[11px] tracking-[0.3px] text-neutral-600">{project.skills.join(' · ').toUpperCase()}</p>
		{/if}
		{#if project.link}
			<a href={project.link} class="self-start text-[11px] text-inherit no-underline">{project.linkLabel}</a>
		{/if}
	</div>
	<div class="mt-2 mb-1 flex w-full justify-center">
		<hr class="w-15 border-3 border-solid text-cv-light" />
	</div>
</div>
