<script lang="ts">
	import '@fontsource/teachers/400.css';
	import '@fontsource/teachers/700.css';

	import { m } from '#lib/paraglide/messages.js';
	import { getLocale, locales, localizeHref } from '#lib/paraglide/runtime.js';
	import { dateFormat } from '#lib/cv/helpers.js';
	import Certificates from './components/first/Certificates.svelte';
	import Formations from './components/first/Formations.svelte';
	import Infos from './components/first/Infos.svelte';
	import Section from './components/first/Section.svelte';
	import Skills from './components/first/Skills.svelte';
	import H1 from './components/fonts/H1.svelte';
	import PageNumber from './components/PageNumber.svelte';
	import Entries from './components/second/Entries.svelte';
	import Entry, { type CvEntry } from './components/second/Entry.svelte';
	import ProjectEntry from './components/second/ProjectEntry.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const cv = $derived(data.cv);
	const current = getLocale();

	const jobs = $derived<CvEntry[]>(
		cv.jobs.map((job) => ({
			key: job.title + job.start,
			date: `${dateFormat(job.start)} - ${dateFormat(job.end)}`,
			title: job.title,
			organization: job.company,
			tasks: job.tasks,
			projects: job.projects
		}))
	);

	// Index of the first item on each page (client-side pagination). Page 1 holds
	// the education; personal projects come next on their own pages, then the jobs.
	const projectPages = $state([0]);
	const jobPages = $state([0]);
	const hasProjects = $derived(cv.personalProjects.length > 0);
	const projectPageCount = $derived(hasProjects ? projectPages.length : 0);
	const total = $derived(1 + projectPageCount + jobPages.length);

	const addPage = (pages: number[]) => (startIndex: number) => {
		if (!pages.includes(startIndex)) pages.push(startIndex);
	};

	// Editing toolbar of the signed-in owner; editor code only loads then.
	// Experiences and projects are edited on the home page.
	const editors = $derived(
		data.signedIn
			? Promise.all([
					import('#lib/components/edit/CvInfoEditor.svelte'),
					import('#lib/components/edit/CertificatesEditor.svelte'),
					import('#lib/components/edit/SocialsEditor.svelte'),
					import('#lib/components/edit/FactsEditor.svelte'),
					import('#lib/components/edit/LanguagesEditor.svelte'),
					import('#lib/components/edit/HobbiesEditor.svelte'),
					import('#lib/components/edit/SkillsEditor.svelte')
				]).then(([info, certificates, socials, facts, languages, hobbies, skills]) => ({
					CvInfoEditor: info.default,
					CertificatesEditor: certificates.default,
					SocialsEditor: socials.default,
					FactsEditor: facts.default,
					LanguagesEditor: languages.default,
					HobbiesEditor: hobbies.default,
					SkillsEditor: skills.default
				}))
			: null
	);
</script>

<svelte:head>
	<title>{m.cv_meta_title()}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="cv-screen min-h-screen bg-neutral-200 text-black">
	<!-- Toolbar (hidden when printing) -->
	<div
		class="toolbar sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 bg-cv-dark px-4 py-3 font-sans text-sm text-white"
	>
		<a href={localizeHref('/')} class="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
			>← {m.cv_back()}</a
		>
		<p class="m-0 text-neutral-300">{m.cv_hint()}</p>
		<div class="flex items-center gap-4">
			{#each locales as locale (locale)}
				<a
					href={localizeHref('/cv', { locale })}
					hreflang={locale}
					aria-current={locale === current ? 'true' : undefined}
					data-sveltekit-reload
					class="inline-flex min-h-11 items-center uppercase {locale === current
						? 'font-bold underline underline-offset-4'
						: 'text-neutral-300 hover:text-white'}">{locale}</a
				>
			{/each}
			<button
				type="button"
				onclick={() => window.print()}
				class="min-h-11 cursor-pointer bg-white px-4 font-medium text-cv-dark hover:bg-neutral-200"
				>{m.cv_print()}</button
			>
		</div>
		{#await editors then loaded}
			{#if loaded}
				<div class="flex basis-full flex-wrap items-center gap-2 border-t border-white/20 pt-3">
					<span class="mr-1 text-neutral-300">{m.edit_cv_toolbar()}</span>
					<loaded.CvInfoEditor />
					<loaded.SkillsEditor context={m.edit_context_cv()} triggerLabel={m.edit_skills_title()} />
					<loaded.CertificatesEditor />
					<loaded.SocialsEditor />
					<loaded.FactsEditor context={m.edit_context_cv()} triggerLabel={m.about_facts()} />
					<loaded.LanguagesEditor context={m.edit_context_cv()} triggerLabel={m.about_languages()} />
					<loaded.HobbiesEditor context={m.edit_context_cv()} triggerLabel={m.about_hobbies()} />
				</div>
			{/if}
		{/await}
	</div>

	<div class="pdf pt-1 font-cv text-[14px] font-normal">
		<div class="page">
			<div class="h-full w-[7cm] max-w-[7cm] min-w-[7cm]">
				<Infos infos={cv.infos} site={data.site} portrait={cv.portrait} />
			</div>
			<div class="right flex h-full flex-col gap-y-5 py-5 pr-5 pl-2">
				<H1><div class="whitespace-pre-line">{cv.infos.title}</div></H1>
				<Section title={m.cv_section_skills()}>
					<Skills levels={data.levels} />
				</Section>
				<Section title={m.cv_section_certificates()}>
					<Certificates certificates={cv.certificates} />
				</Section>
				<Section title={m.cv_section_formations()}>
					<Formations formations={cv.formations} />
				</Section>
			</div>
			<PageNumber page={1} {total} />
		</div>
		{#if hasProjects}
			{#each projectPages as start, index (start)}
				<div class="page">
					<Entries
						title={m.cv_section_personal_projects()}
						items={cv.personalProjects}
						key={(project) => project.name}
						addPage={addPage(projectPages)}
						{start}
					>
						{#snippet item(project)}
							<ProjectEntry {project} />
						{/snippet}
					</Entries>
					<PageNumber page={index + 2} {total} />
				</div>
			{/each}
		{/if}
		{#each jobPages as start, index (start)}
			<div class="page">
				<Entries title={m.cv_section_jobs()} items={jobs} key={(job) => job.key} addPage={addPage(jobPages)} {start}>
					{#snippet item(entry)}
						<Entry {entry} />
					{/snippet}
				</Entries>
				<PageNumber page={1 + projectPageCount + index + 1} {total} />
			</div>
		{/each}
	</div>
</div>

<style>
	.pdf :global(*) {
		box-sizing: border-box;
	}

	.page {
		width: 21cm;
		height: 29.7cm;
		margin: 1cm auto;
		border: 1px #d3d3d3 solid;
		border-radius: 5px;
		background: white;
		box-shadow: 0 0 5px rgba(0, 0, 0, 0.1);
		display: flex;
		flex-wrap: nowrap;
		flex-shrink: 0;
		position: relative;
		overflow: hidden;
	}

	@page {
		size: A4;
		margin: 0;
	}

	@media print {
		.toolbar {
			display: none;
		}
		.cv-screen {
			background: none;
		}
		.page {
			-webkit-print-color-adjust: exact !important;
			print-color-adjust: exact !important;
			margin: 0;
			border: initial;
			border-radius: initial;
			box-shadow: initial;
			background: initial;
			page-break-after: always;
			break-after: page;
			padding-top: 0;
		}
		.pdf {
			padding: 0;
		}
	}
</style>
