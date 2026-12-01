<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const reason = $derived(form?.reason ?? (data.valid ? null : data.reason));
</script>

<svelte:head>
	<title>{m.oauth_meta_title()}</title>
</svelte:head>

<div class="flex w-full max-w-110 flex-col gap-8">
	<div class="flex flex-col gap-3.5">
		<p class="kicker">{m.admin_kicker()}</p>
		<h1 class="m-0 font-display text-5xl leading-[1.05] font-normal tracking-[-1px] text-fg-strong">
			{reason ? m.oauth_invalid_title() : m.oauth_title()}
		</h1>
	</div>

	{#if reason || !data.valid}
		<p role="alert" class="m-0 border-l-3 border-accent bg-surface px-4 py-3.5 text-[15px]">
			{m.oauth_invalid({ reason: reason ?? '' })}
		</p>
	{:else}
		<div class="flex flex-col gap-5 border-t-2 border-border-strong pt-6">
			<p class="m-0 text-lg leading-[1.5]">{m.oauth_request({ client: data.client })}</p>
			<div class="flex flex-col gap-2 text-[15px]">
				<p class="m-0 font-medium text-fg-strong">{m.oauth_can()}</p>
				<ul class="m-0 flex flex-col gap-1.5 pl-5 text-fg-muted">
					<li>{m.oauth_can_read()}</li>
					<li>{m.oauth_can_propose()}</li>
				</ul>
				<p class="m-0 pt-1 text-fg-muted">{m.oauth_cannot()}</p>
			</div>
			<p class="m-0 font-mono text-xs text-fg-subtle">{m.oauth_redirect({ host: data.redirectHost })}</p>
		</div>

		<!-- Posts to this URL: the authorization request stays in the query -->
		<form method="POST" class="flex flex-wrap justify-end gap-3">
			<button type="submit" name="decision" value="deny" class="btn-outline min-h-12 cursor-pointer px-6 text-[15px]"
				>{m.oauth_deny()}</button
			>
			<button type="submit" name="decision" value="allow" class="btn-primary min-h-12 cursor-pointer px-6 text-[15px]"
				>{m.oauth_allow()}</button
			>
		</form>
	{/if}
</div>
