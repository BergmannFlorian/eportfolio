// Home page and CV page data built from the test database (db/test/fixtures.sql).
import { afterAll, describe, expect, it } from 'vitest';
import { resetPool } from '#lib/server/db/index.js';
import { getCV, getHiddenJourney, getHomeContent, getPersonalProjects, getSiteContact } from './index.js';
import { ageFromIso } from './portfolio.js';

afterAll(async () => {
	await resetPool();
});

describe('getHomeContent', () => {
	it('builds the home page in French', async () => {
		const home = await getHomeContent('fr');
		expect(home).toMatchObject({
			headline: 'Développeuse test',
			bio: 'Bio en français.',
			about: 'À propos en français.',
			email: 'jane@example.com',
			stack: ['TypeScript', 'SvelteKit'],
			works: [{ name: 'Acme Shop', domain: 'acme-shop.example.com', url: 'https://www.acme-shop.example.com' }],
			skills: [
				{ title: 'Langages', items: ['TypeScript', 'SQL'] },
				{ title: 'Frameworks', items: ['SvelteKit'] },
				{ title: 'Outils', items: ['Git'] }
			],
			hobbies: [
				{ name: 'Cuisine', why: 'Rigueur' },
				{ name: 'Lecture', why: 'Concentration' }
			]
		});
		// Computed age first, then the facts shown on the site
		expect(home.facts).toEqual([
			{ label: 'Âge', value: `${ageFromIso('1990-05-15')} ans` },
			{ label: 'Domicile', value: 'Lausanne' },
			{ label: 'Nationalité', value: 'Suisse' }
		]);
	});

	it('splits client works from personal projects', async () => {
		const fr = await getHomeContent('fr');
		// Client grid: featured projects tied to an experience only
		expect(fr.works).toEqual([
			{
				projectId: 1,
				name: 'Acme Shop',
				image: { url: '/media/abcdefabcdefabcdefabcdefabcdefab.webp', alt: 'Boutique Acme' },
				domain: 'acme-shop.example.com',
				url: 'https://www.acme-shop.example.com',
				skills: ['SvelteKit 2']
			}
		]);
		expect(fr.personalWorks).toEqual([
			{
				projectId: 3,
				name: 'Side Project',
				image: null,
				description: 'Application de test',
				skills: ['TypeScript 5', 'SvelteKit'],
				url: 'https://side.example.com',
				domain: 'side.example.com'
			}
		]);
		const en = await getHomeContent('en');
		expect(en.personalWorks[0].description).toBe('Test app');
	});

	it('lists the experiences shown on the site, most recent first, with readable periods', async () => {
		const fr = await getHomeContent('fr');
		expect(fr.jobs).toEqual([
			{
				experienceId: 1,
				onSite: true,
				start: '2023-01-01',
				date: "Janv. 2023 – aujourd'hui",
				role: 'Développeuse web',
				org: 'Acme SA',
				organizationId: 1,
				logo: '/media/fedcba9876543210fedcba9876543210.svg'
			},
			{
				experienceId: 3,
				onSite: true,
				start: '2019-09-01',
				date: '2019 – 2022',
				role: 'Diplôme test',
				org: 'École Test',
				organizationId: 2,
				logo: null
			}
		]);
		// Hidden experiences, for the signed-in owner only
		expect((await getHiddenJourney('fr')).map((job) => [job.experienceId, job.onSite])).toEqual([[2, false]]);
		const en = await getHomeContent('en');
		expect(en.jobs[0].date).toBe('Jan 2023 – present');
	});

	it('returns the uploaded portrait, its description falling back to French', async () => {
		const portrait = { url: '/media/0123456789abcdef0123456789abcdef.webp', alt: 'Portrait de Jane' };
		expect((await getHomeContent('fr')).portrait).toEqual(portrait);
		expect((await getHomeContent('en')).portrait).toEqual(portrait);
		expect((await getCV('en')).cv.portrait).toEqual(portrait);
		// Project image description is translated
		expect((await getHomeContent('en')).works[0].image?.alt).toBe('Acme shop');
	});
});

describe('getPersonalProjects', () => {
	it('lists every personal project with its details, featured or not', async () => {
		const fr = await getPersonalProjects('fr');
		expect(fr.map((project) => project.id)).toEqual(['side-project', 'tiny-app']);
		expect(fr[0]).toEqual({
			id: 'side-project',
			projectId: 3,
			image: null,
			kind: 'script',
			kindLabel: 'Script',
			name: 'Side Project',
			description: 'Application de test',
			skills: ['TypeScript 5', 'SvelteKit'],
			url: 'https://side.example.com',
			domain: 'side.example.com',
			visitLabel: 'Voir le projet',
			highlights: ['Point clé'],
			snippet: '$ side --help',
			facts: [
				{ label: 'Type', value: 'Script' },
				{ label: 'Année', value: '2024' },
				{ label: 'Statut', value: 'Archivé' },
				{ label: 'Hébergement', value: 'GitHub' }
			],
			hasMore: true
		});
	});

	it('hides the "More info" button when the card already shows everything', async () => {
		const [, tinyApp] = await getPersonalProjects('en');
		expect(tinyApp).toMatchObject({ kindLabel: 'App', url: null, facts: [{ label: 'Type', value: 'App' }], hasMore: false });
	});
});

describe('getSiteContact', () => {
	it('returns the e-mail and LinkedIn URL', async () => {
		expect(await getSiteContact('fr')).toEqual({
			email: 'jane@example.com',
			linkedin: 'https://linkedin.com/in/jane-doe'
		});
	});
});

describe('getCV', () => {
	it('keeps the legacy CV format used by the /cv components', async () => {
		const { cv, skills } = await getCV('fr');
		expect(cv.infos.contact).toEqual({
			name: 'Jane Doe',
			email: 'jane@example.com',
			city: '1000 Lausanne',
			age: ageFromIso('1990-05-15')
		});
		expect(cv.infos.socials).toEqual([{ name: 'linkedin', link: 'linkedin.com/in/jane-doe' }]);
		expect(cv.infos.hobbys).toEqual(['Cuisine (rigueur)', 'Lecture (concentration)']);
		expect(cv.jobs.map((job) => job.title)).toEqual(['Développeuse web', 'Employée']);
		expect(cv.formations[0]).toMatchObject({
			name: 'Diplôme test',
			degree: 'Informatique',
			company: 'École Test',
			start: '01.09.2019',
			end: '31.07.2022'
		});
		// Skills referenced by index into the catalog
		const job = cv.jobs[0];
		expect(job.skills.langs.map((i) => skills.langs[i])).toEqual(['TypeScript']);
		expect(job.skills.libs.map((i) => skills.libs[i])).toEqual(['SvelteKit']);
		expect(cv.certificates).toEqual([
			{ title: 'Test Certificate', date: '14.03.2024', link: 'https://example.com/cert' }
		]);
	});

	it('lists every personal project, featured or not', async () => {
		const { cv } = await getCV('en');
		expect(cv.personalProjects).toEqual([
			{
				name: 'Side Project',
				kind: 'Script',
				description: 'Test app',
				// The detail ticked for the CV
				highlights: ['Highlight'],
				skills: ['TypeScript 5', 'SvelteKit'],
				link: 'https://side.example.com',
				linkLabel: 'side.example.com'
			},
			{
				name: 'Tiny App',
				kind: 'App',
				description: '',
				highlights: [],
				skills: [],
				link: null,
				linkLabel: null
			}
		]);
	});
});
