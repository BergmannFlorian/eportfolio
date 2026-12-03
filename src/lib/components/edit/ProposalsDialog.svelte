<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import type { Localized } from '#lib/content/edit.js';
	import type { ConnectedClient, ProjectSheet, ProposalList, ProposalView, SheetTechnology } from '#lib/content/proposal.js';
	import { skillLabel } from '#lib/cv/skills.js';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { FIELD, HINT, LABEL } from './field.js';

	/**
	 * Header button + dialog of the owner: project sheets proposed through the MCP server
	 * (what changes, accept or reject) and the apps connected to it through OAuth.
	 */
	let { count, class: className = '' }: { count: number; class?: string } = $props();

	let dialog: HTMLDialogElement;
	let tab = $state<'pending' | 'access'>('pending');
	let list = $state<ProposalList | null>(null);
	let clients = $state<ConnectedClient[] | null>(null);
	let error = $state<string | null>(null);
	let busy = $state(false);
	/** Owner choices per proposal: experience, category of each new technology */
	let choices = $state<Record<number, { experienceId: number | null; newSkills: Record<string, number | null> }>>({});
	let showAll = $state<Record<number, boolean>>({});
	let copied = $state<string | null>(null);

	// How to connect Claude: OAuth does the rest (sign-in, then authorization)
	const mcpUrl = $derived(new URL('/mcp', page.url.origin).href);
	const connectCommand = $derived(`claude mcp add --transport http --scope user portfolio ${mcpUrl}`);

	const locale = getLocale();
	const uid = $props.id();
	const date = (iso: string) =>
		new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

	async function loadProposals() {
		const response = await fetch('/admin/proposals');
		if (!response.ok) throw new Error(String(response.status));
		list = await response.json();
		for (const proposal of list!.proposals) {
			choices[proposal.id] ??= {
				experienceId: proposal.projectId === null ? proposal.suggestedExperienceId : proposal.currentExperienceId,
				// New technologies go to the first category unless the owner picks another one
				newSkills: Object.fromEntries(proposal.newTechnologies.map((name) => [name, list!.categories[0]?.id ?? null]))
			};
		}
	}

	async function loadClients() {
		const response = await fetch('/admin/mcp-clients');
		if (!response.ok) throw new Error(String(response.status));
		clients = await response.json();
	}

	async function open() {
		error = null;
		tab = 'pending';
		dialog.showModal();
		try {
			await loadProposals();
		} catch {
			error = m.proposals_error();
		}
	}

	async function showTab(next: 'pending' | 'access') {
		tab = next;
		error = null;
		if (next === 'access') {
			try {
				await loadClients();
			} catch {
				error = m.clients_error();
			}
		}
	}

	async function decideProposal(proposal: ProposalView, action: 'accept' | 'reject') {
		if (busy || (action === 'reject' && !confirm(m.proposals_reject_confirm()))) return;
		busy = true;
		error = null;
		try {
			const choice = choices[proposal.id];
			const response = await fetch(`/admin/proposals/${proposal.id}`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(
					action === 'reject' ? { action } : { action, experienceId: choice.experienceId, newSkills: choice.newSkills }
				)
			});
			if (!response.ok) throw new Error(String(response.status));
			await loadProposals();
			await invalidateAll();
		} catch {
			error = m.proposals_error();
		} finally {
			busy = false;
		}
	}

	async function revoke(client: ConnectedClient) {
		if (busy || !confirm(m.clients_revoke_confirm({ name: client.name }))) return;
		busy = true;
		error = null;
		try {
			const response = await fetch(`/admin/mcp-clients?${new URLSearchParams({ id: client.id })}`, { method: 'DELETE' });
			if (!response.ok) throw new Error(String(response.status));
			await loadClients();
		} catch {
			error = m.clients_error();
		} finally {
			busy = false;
		}
	}

	async function copy(text: string, key: string) {
		await navigator.clipboard.writeText(text);
		copied = key;
		setTimeout(() => (copied = copied === key ? null : copied), 2000);
	}

	// ─── What a proposal changes ───────────────────────────────────────────────

	type Field = keyof ProjectSheet;
	const fields: { key: Field; label: () => string }[] = [
		{ key: 'name', label: () => m.edit_project_name() },
		{ key: 'employer', label: () => m.proposals_employer() },
		{ key: 'kind', label: () => m.edit_project_kind() },
		{ key: 'url', label: () => m.edit_project_url() },
		{ key: 'year', label: () => m.edit_project_year() },
		{ key: 'status', label: () => m.edit_project_status() },
		{ key: 'hosting', label: () => m.edit_project_hosting() },
		{ key: 'snippet', label: () => m.edit_project_snippet() },
		{ key: 'technologies', label: () => m.edit_project_skills() },
		{ key: 'description', label: () => m.edit_project_tasks() },
		{ key: 'longDescription', label: () => m.edit_project_long() },
		{ key: 'highlights', label: () => m.edit_project_details() },
		{ key: 'featured', label: () => m.edit_project_featured() },
		{ key: 'cvDescription', label: () => m.edit_project_cv_description() },
		{ key: 'homeDescription', label: () => `${m.edit_project_descriptions()} · ${m.edit_project_place_home()}` },
		{ key: 'pageDescription', label: () => `${m.edit_project_descriptions()} · ${m.edit_project_place_page()}` }
	];
	const kinds: Record<string, () => string> = {
		website: () => m.project_kind_website(),
		script: () => m.project_kind_script(),
		app: () => m.project_kind_app()
	};
	const statuses: Record<string, () => string> = {
		online: () => m.project_status_online(),
		in_progress: () => m.project_status_in_progress(),
		archived: () => m.project_status_archived()
	};

	const isEmpty = (value: unknown) =>
		value === null ||
		value === '' ||
		(Array.isArray(value) && value.length === 0) ||
		(typeof value === 'object' && value !== null && !Array.isArray(value) && Object.values(value).every((v) => !v));

	const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

	/** Rows to show: the changed fields (all the filled ones for a new project), or every field */
	function rows(proposal: ProposalView) {
		return fields.filter(({ key }) => {
			if (showAll[proposal.id]) return true;
			return proposal.current === null ? !isEmpty(proposal.sheet[key]) : !same(proposal.sheet[key], proposal.current[key]);
		});
	}

	/** Plain text of a scalar field */
	function scalar(key: Field, value: unknown): string {
		if (isEmpty(value)) return m.proposals_empty_value();
		if (key === 'featured') return value ? m.proposals_yes() : m.proposals_no();
		if (key === 'kind') return kinds[String(value)]?.() ?? String(value);
		if (key === 'status') return statuses[String(value)]?.() ?? String(value);
		if (key === 'cvDescription' || key === 'homeDescription' || key === 'pageDescription') {
			return value === 'long' ? m.edit_project_cv_long() : m.edit_project_cv_short();
		}
		return String(value);
	}
</script>

{#snippet localizedText(value: Localized)}
	{#each Object.entries(value).filter(([, text]) => text) as [lang, text] (lang)}
		<span class="block"><span class="font-mono text-[11px] text-fg-subtle uppercase">{lang}</span> {text}</span>
	{/each}
{/snippet}

{#snippet fieldValue(key: Field, value: unknown, newTechnologies: string[])}
	{#if isEmpty(value)}
		<span class="text-fg-subtle">{m.proposals_empty_value()}</span>
	{:else if key === 'technologies'}
		<span class="flex flex-wrap gap-1.5">
			{#each value as SheetTechnology[] as { name, version } (name)}
				<span
					class="border px-2 py-0.5 font-mono text-[11px] {newTechnologies.includes(name)
						? 'border-accent text-accent'
						: 'border-chip-border'}">{skillLabel(name, version)}</span
				>
			{/each}
		</span>
	{:else if key === 'description' || key === 'highlights'}
		<ul class="m-0 flex list-disc flex-col gap-1.5 pl-4">
			{#each value as Localized[] as item, i (i)}
				<li>{@render localizedText(item)}</li>
			{/each}
		</ul>
	{:else if key === 'longDescription'}
		<span class="flex flex-col gap-1.5">{@render localizedText(value as Localized)}</span>
	{:else}
		<span class="whitespace-pre-line">{scalar(key, value)}</span>
	{/if}
{/snippet}

<button
	type="button"
	onclick={open}
	aria-label={m.proposals_button({ count })}
	title={m.proposals_button({ count })}
	class="relative flex size-11 shrink-0 cursor-pointer items-center justify-center border-[1.5px] border-border-strong text-fg hover:bg-inverse hover:text-inverse-fg {className}"
>
	<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13h4l2 3h4l2-3h4" /><path d="M5.5 5h13L21 13v6H3v-6z" /></svg>
	{#if count > 0}
		<span
			aria-hidden="true"
			class="absolute -top-2 -right-2 flex min-w-5 items-center justify-center bg-accent px-1 font-mono text-[11px] leading-5 text-accent-fg"
			>{count}</span
		>
	{/if}
</button>

<dialog
	bind:this={dialog}
	aria-labelledby="{uid}-title"
	class="m-auto max-h-[calc(100dvh-32px)] w-[calc(100%-32px)] max-w-[72rem] flex-col border-0 border-t-2 border-border-strong bg-surface p-0 text-fg backdrop:bg-[rgb(20_20_20/0.55)] open:flex"
>
	<div class="flex items-baseline justify-between gap-4 px-7 pt-6">
		<div class="flex flex-col gap-1.5">
			<p class="m-0 font-mono text-[13px] text-accent">{m.proposals_context()}</p>
			<h2 id="{uid}-title" class="m-0 font-display text-3xl leading-[1.1] font-normal text-fg-strong">
				{m.proposals_title()}
			</h2>
		</div>
		<button
			type="button"
			onclick={() => dialog.close()}
			aria-label={m.proposals_close()}
			class="flex size-11 shrink-0 cursor-pointer items-center justify-center text-fg-subtle hover:text-fg-strong"
		>
			<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
		</button>
	</div>

	<div class="flex border-b border-border px-7 pt-4">
		{#each [{ key: 'pending', label: `${m.proposals_tab_pending()} (${list?.proposals.length ?? count})` }, { key: 'access', label: m.proposals_tab_access() }] as item (item.key)}
			<button
				type="button"
				aria-pressed={tab === item.key}
				onclick={() => showTab(item.key as 'pending' | 'access')}
				class="-mb-px min-h-11 cursor-pointer border-b-2 px-4 text-[15px] {tab === item.key
					? 'border-accent font-medium text-fg-strong'
					: 'border-transparent text-fg-muted hover:text-fg-strong'}">{item.label}</button
			>
		{/each}
	</div>

	<div class="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-7 py-6">
		{#if error}
			<p role="alert" class="m-0 border-l-3 border-accent bg-bg px-3.5 py-3 text-[15px]">{error}</p>
		{/if}

		{#if tab === 'pending'}
			{#if list === null}
				<p class="m-0 py-10 text-center text-fg-muted">{m.edit_loading()}</p>
			{:else if list.proposals.length === 0}
				<p class="m-0 border-[1.5px] border-dashed border-chip-border bg-bg px-6 py-10 text-center text-fg-muted">
					{m.proposals_empty()}
				</p>
			{:else}
				{#each list.proposals as proposal (proposal.id)}
					{@const choice = choices[proposal.id]}
					{@const shown = rows(proposal)}
					<article class="flex flex-col gap-4 border border-border bg-bg p-5">
						<header class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
							<h3 class="m-0 font-display text-2xl font-normal text-fg-strong">
								{proposal.current === null
									? m.proposals_new({ project: proposal.sheet.name })
									: m.proposals_update({ project: proposal.current.name })}
							</h3>
							<span class="font-mono text-xs text-fg-subtle">
								{proposal.source
									? m.proposals_from({ source: proposal.source, date: date(proposal.createdAt) })
									: m.proposals_from_unknown({ date: date(proposal.createdAt) })}
							</span>
						</header>

						{#if proposal.summary}
							<div class="flex flex-col gap-1 border-l-3 border-border-strong pl-3.5">
								<span class={LABEL}>{m.proposals_summary()}</span>
								<p class="m-0 text-[15px] whitespace-pre-line text-fg-muted">{proposal.summary}</p>
							</div>
						{/if}

						{#if shown.length === 0}
							<p class="m-0 text-[15px] text-fg-muted">{m.proposals_no_change()}</p>
						{:else}
							<div class="overflow-x-auto">
								<table class="w-full min-w-160 border-collapse text-sm">
									<thead>
										<tr class="border-b-2 border-border-strong text-left">
											<th class="w-40 py-2 pr-3 font-medium text-fg-subtle">{m.proposals_field()}</th>
											{#if proposal.current !== null}
												<th class="py-2 pr-3 font-medium text-fg-subtle">{m.proposals_current()}</th>
											{/if}
											<th class="py-2 font-medium text-fg-subtle">{m.proposals_proposed()}</th>
										</tr>
									</thead>
									<tbody>
										{#each shown as { key, label } (key)}
											{@const changed = proposal.current !== null && !same(proposal.sheet[key], proposal.current[key])}
											<tr class="border-b border-border align-top">
												<th scope="row" class="py-2.5 pr-3 text-left font-medium">
													{label()}
													{#if changed}<span aria-hidden="true" class="text-accent"> ●</span>{/if}
												</th>
												{#if proposal.current !== null}
													<td class="py-2.5 pr-3 text-fg-muted">
														{@render fieldValue(key, proposal.current[key], [])}
													</td>
												{/if}
												<td class="py-2.5 {changed ? 'bg-accent/6' : ''}">
													{@render fieldValue(key, proposal.sheet[key], proposal.newTechnologies)}
												</td>
											</tr>
										{/each}
									</tbody>
								</table>
							</div>
						{/if}
						<button
							type="button"
							onclick={() => (showAll[proposal.id] = !showAll[proposal.id])}
							class="min-h-9 cursor-pointer self-start text-sm text-fg-muted underline underline-offset-4 hover:text-accent"
							>{showAll[proposal.id] ? m.proposals_changed_only() : m.proposals_show_all()}</button
						>

						<!-- Owner choices before publishing -->
						<div class="flex flex-wrap items-start gap-x-8 gap-y-4 border-t border-border pt-4">
							<div class="flex min-w-64 flex-col gap-1.5">
								<label for="{uid}-{proposal.id}-experience" class={LABEL}>{m.proposals_experience()}</label>
								<select
									id="{uid}-{proposal.id}-experience"
									bind:value={choice.experienceId}
									class="{FIELD} cursor-pointer"
								>
									<option value={null}>{m.proposals_personal()}</option>
									{#each list.experiences as experience (experience.id)}
										<option value={experience.id}>{experience.label}</option>
									{/each}
								</select>
							</div>
							{#if proposal.newTechnologies.length > 0}
								<fieldset class="m-0 flex min-w-0 flex-1 flex-col gap-2 border-0 p-0">
									<legend class="pb-1 {LABEL}">
										{m.proposals_new_skills()} <span class={HINT}>{m.proposals_new_skills_hint()}</span>
									</legend>
									{#each proposal.newTechnologies as name (name)}
										<div class="flex flex-wrap items-center gap-3">
											<span class="min-w-32 font-mono text-sm text-accent">{name}</span>
											<select
												aria-label={name}
												bind:value={choice.newSkills[name]}
												class="{FIELD} min-h-10 w-auto cursor-pointer"
											>
												{#each list.categories as category (category.id)}
													<option value={category.id}>{category.name}</option>
												{/each}
												<option value={null}>{m.proposals_skip_skill()}</option>
											</select>
										</div>
									{/each}
								</fieldset>
							{/if}
						</div>

						<div class="flex flex-wrap justify-end gap-3">
							<button
								type="button"
								disabled={busy}
								onclick={() => decideProposal(proposal, 'reject')}
								class="btn-outline min-h-11 cursor-pointer px-5 text-[15px] disabled:opacity-45"
								>{m.proposals_reject()}</button
							>
							<button
								type="button"
								disabled={busy}
								onclick={() => decideProposal(proposal, 'accept')}
								class="btn-primary min-h-11 cursor-pointer px-5 text-[15px] disabled:cursor-not-allowed disabled:opacity-45"
								>{m.proposals_accept()}</button
							>
						</div>
					</article>
				{/each}
			{/if}
		{:else}
			<p class="m-0 max-w-[60ch] text-[15px] text-fg-muted">{m.clients_intro()}</p>

			<!-- How to connect: OAuth asks for the sign-in and the authorization -->
			<section class="flex flex-col gap-3 border-l-3 border-border-strong bg-bg px-4 py-4">
				<h3 class="m-0 {LABEL}">{m.clients_connect_title()}</h3>
				{#each [{ key: 'code', label: m.clients_connect_code(), text: connectCommand }, { key: 'web', label: m.clients_connect_web(), text: mcpUrl }] as item (item.key)}
					<div class="flex flex-col gap-1.5">
						<span class="text-sm text-fg-muted">{item.label}</span>
						<div class="flex items-start gap-2">
							<code class="min-w-0 flex-1 border border-border bg-surface px-3 py-2 font-mono text-xs break-all">{item.text}</code>
							<button
								type="button"
								onclick={() => copy(item.text, item.key)}
								class="btn-outline min-h-9 shrink-0 cursor-pointer px-3 text-sm"
								>{copied === item.key ? m.clients_copied() : m.clients_copy()}</button
							>
						</div>
					</div>
				{/each}
				<p class="m-0 text-sm text-fg-subtle">{m.clients_connect_after()}</p>
			</section>

			{#if clients === null}
				<p class="m-0 text-fg-muted">{m.edit_loading()}</p>
			{:else if clients.length === 0}
				<p class="m-0 text-fg-muted">{m.clients_empty()}</p>
			{:else}
				<ul class="m-0 flex list-none flex-col border-t border-border p-0">
					{#each clients as client (client.id)}
						<li class="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3">
							<span class="flex flex-col gap-0.5">
								<span class="font-medium">{client.name}</span>
								<span class="text-sm text-fg-subtle">
									{m.clients_created_at({ date: date(client.createdAt) })} ·
									{client.lastUsedAt ? m.clients_last_used({ date: date(client.lastUsedAt) }) : m.clients_never_used()}
								</span>
							</span>
							<button
								type="button"
								disabled={busy}
								onclick={() => revoke(client)}
								class="min-h-10 cursor-pointer text-sm text-fg-muted underline underline-offset-4 hover:text-accent disabled:opacity-45"
								>{m.clients_revoke()}</button
							>
						</li>
					{/each}
				</ul>
			{/if}
		{/if}
	</div>
</dialog>
