import { builtinModules } from "node:module";
import { BuilderForm } from "./builder-form.tsx";
import "./builder.css";
import { recipes } from "./recipes.ts";
import type { Reference } from "./reference.ts";

const labels: Record<string, string> = {
	pnpm: "pnpm",
	npm: "npm",
	web: "Web",
	mobile: "Mobile",
	none: "None",
	self: "Same app",
	flat: "Flat",
	scoped: "Scoped",
	mysql: "MySQL",
	postgresql: "PostgreSQL",
	sqlite: "SQLite",
	"base-ui": "Base UI",
	radix: "Radix UI",
	"email-password": "Email and password",
	"email-otp": "Email OTP",
	"magic-link": "Magic link",
	"two-factor": "Two-factor",
	planetscale: "PlanetScale",
	"prisma-postgres": "Prisma Postgres",
	smtp: "SMTP",
};

const steps = [
	{ id: "project", title: "Project" },
	{ id: "apps", title: "Apps" },
	{ id: "services", title: "Backend and Data" },
	{ id: "auth", title: "Authentication" },
	{ id: "tools", title: "Styling and Tools" },
];

interface Choice {
	value: string;
	label: string;
	slots: string;
	hosts: string;
}

function catalog(reference: Reference) {
	const fields = new Map(reference.keys.map((field) => [field.name, field]));
	const entries = new Map(reference.entries.map((entry) => [entry.id, entry]));

	function field(key: string) {
		const data = fields.get(key);
		if (!data?.enabled) throw new Error(`Missing Builder Field: ${key}`);
		return data;
	}

	function choices(key: string): Choice[] {
		return field(key)
			.choices.filter(
				({ available, value }) =>
					available && entries.get(value)?.available !== false,
			)
			.map(({ value }) => {
				const entry = key === "packageManager" ? undefined : entries.get(value);
				return {
					value,
					label:
						entry?.name ??
						labels[value] ??
						value.replace(/^./, (letter) => letter.toUpperCase()),
					slots: entry?.slots?.join(" ") ?? "",
					hosts: entry?.frameworks?.join(" ") ?? "",
				};
			});
	}

	function options(key: string) {
		const list = choices(key);
		if (!list.length) throw new Error(`Missing Builder Options: ${key}`);
		return list;
	}

	return { field, choices, options };
}

function Heading({ id, title }: { id: string; title: string }) {
	return (
		<h2>
			<a href={`#${id}`}>{title}</a>
		</h2>
	);
}

function Optional({ title }: { title: string }) {
	return (
		<span>
			{`${title} `}
			<span className="hint">(optional)</span>
		</span>
	);
}

function Select({
	name,
	title,
	choices,
	preselect = false,
}: {
	name: string;
	title: string;
	choices: Choice[];
	preselect?: boolean;
}) {
	return (
		<label>
			<span>{title}</span>
			<span className="select">
				<select defaultValue={preselect ? choices[0]?.value : ""} name={name}>
					<option value="">Forge default</option>
					{choices.map(({ value, label, slots, hosts }) => (
						<option
							data-hosts={hosts}
							data-slots={slots}
							key={value}
							value={value}
						>
							{label}
						</option>
					))}
				</select>
			</span>
		</label>
	);
}

function Checks({
	name,
	title,
	choices,
}: {
	name: string;
	title: string;
	choices: Choice[];
}) {
	return (
		<fieldset name={`${name}-group`}>
			<legend>{title}</legend>
			{name === "platforms" ? null : (
				<label className="default">
					<input data-default={name} defaultChecked type="checkbox" />
					<span>{`Use default ${title.toLowerCase()}`}</span>
				</label>
			)}
			<div className="checks">
				{choices.map(({ value, label }) => (
					<label key={value}>
						<input
							defaultChecked={name === "platforms" && value === "web"}
							name={name}
							type="checkbox"
							value={value}
						/>
						<span>{label}</span>
					</label>
				))}
			</div>
		</fieldset>
	);
}

export function StackBuilder({ reference }: { reference: Reference }) {
	const { field, choices, options } = catalog(reference);
	const flags =
		reference.commands.find((command) => command.name === "create")?.flags ??
		[];

	const flagNames = flags.flatMap(
		({ label }) => label.match(/--[\w-]+/g) ?? [],
	);

	const addons = reference.entries
		.filter((entry) => entry.kind === "addon" && entry.available)
		.map((entry) => entry.id);

	const frameworks = options("webApps[].framework").map(({ value, label }) => ({
		value,
		label,
	}));

	return (
		<div className="not-prose forge-builder">
			<BuilderForm
				frameworks={frameworks}
				presets={recipes.map(({ config }) => config)}
			>
				<div className="steps">
					<nav aria-label="Builder sections">
						<ul>
							{[...steps, { id: "export", title: "Command" }].map(
								({ id, title }) => (
									<li key={id}>
										<a href={`#${id}`}>{title}</a>
									</li>
								),
							)}
						</ul>
					</nav>

					<section id="project" tabIndex={-1}>
						<div className="heading">
							<Heading id="project" title="Project" />
							<button className="secondary" id="import" type="button">
								Import forge.json
							</button>
						</div>
						<input
							accept=".json,application/json"
							hidden
							id="config-file"
							type="file"
						/>
						<p id="import-status" role="status" />
						<div className="fields">
							<label>
								<span>Project name</span>
								<input
									data-limit={field("name").maxLength}
									defaultValue="my-app"
									name="name"
									required
								/>
							</label>
							<Select
								choices={options("packageManager")}
								name="packageManager"
								preselect
								title="Package manager"
							/>
							<label>
								<Optional title="Slug" />
								<input
									data-pattern={field("slug").pattern ?? ""}
									data-reserved={builtinModules.join(" ")}
									name="slug"
									placeholder="From project name"
								/>
							</label>
							<label>
								<Optional title="Path" />
								<input name="path" placeholder="./my-app" />
							</label>
						</div>
					</section>

					<section id="apps" tabIndex={-1}>
						<Heading id="apps" title="Apps" />
						<Checks
							choices={choices("platforms")}
							name="platforms"
							title="Platforms"
						/>
						<div className="fields">
							<Select
								choices={options("web")}
								name="web"
								preselect
								title="Primary web framework"
							/>
							<label>
								<span>Primary app name</span>
								<input
									data-pattern={field("webName").pattern ?? ""}
									data-reserved={[...addons, "root"].join(" ")}
									name="webName"
									placeholder="web"
								/>
							</label>
						</div>
						<div id="secondary" />
						<div className="row">
							<button className="secondary" id="add-app" type="button">
								Add web app
							</button>
							<label>
								<input id="empty-apps" type="checkbox" />
								<span>No secondary web apps</span>
							</label>
						</div>
						<div className="fields">
							<Select
								choices={options("mobile")}
								name="mobile"
								preselect
								title="Mobile framework"
							/>
							<Select
								choices={options("nativeStyleFramework")}
								name="nativeStyleFramework"
								title="Mobile styling"
							/>
						</div>
					</section>

					<section id="services" tabIndex={-1}>
						<Heading id="services" title="Backend and Data" />
						<div className="fields">
							<Select
								choices={options("backend")}
								name="backend"
								title="Backend"
							/>
							<Select choices={options("rpc")} name="rpc" title="RPC" />
							<Select
								choices={options("database")}
								name="database"
								title="Database"
							/>
							<Select choices={options("orm")} name="orm" title="ORM" />
							<Select
								choices={options("databaseProvider")}
								name="databaseProvider"
								title="Database provider"
							/>
							<Select
								choices={options("emailProvider")}
								name="emailProvider"
								title="Email provider"
							/>
						</div>
					</section>

					<section id="auth" tabIndex={-1}>
						<Heading id="auth" title="Authentication" />
						<div className="fields">
							<Select
								choices={options("authentication")}
								name="authentication"
								title="Authentication provider"
							/>
						</div>
						<Checks
							choices={choices("authMethods")}
							name="authMethods"
							title="Sign-in methods"
						/>
						<Checks
							choices={choices("authPlugins")}
							name="authPlugins"
							title="Auth plugins"
						/>
					</section>

					<section id="tools" tabIndex={-1}>
						<Heading id="tools" title="Styling and Tools" />
						<div className="fields">
							<Select
								choices={options("style")}
								name="style"
								title="Web styling"
							/>
							<Select
								choices={options("uiLibrary")}
								name="uiLibrary"
								title="UI library"
							/>
							<Select
								choices={options("linter")}
								name="linter"
								title="Linter"
							/>
							<Select
								choices={options("catalogs")}
								name="catalogs"
								title="pnpm catalogs"
							/>
						</div>
						<Checks
							choices={choices("addons")}
							name="addons"
							title="Optional addons"
						/>
					</section>
				</div>

				<section id="export" tabIndex={-1}>
					<Heading id="export" title="Create Your Project" />
					<p id="issue" role="alert" />
					<div className="terminal">
						<div>
							<span>Terminal</span>
							<button className="secondary" disabled type="button">
								Copy
							</button>
						</div>
						<pre>
							<code
								data-flags={flagNames.join(" ")}
								data-version={reference.version}
							/>
						</pre>
					</div>
					<p hidden id="save">
						Save <code>forge.json</code> in the directory where you run the
						command. Some choices require the file.
					</p>
					<div className="actions">
						<button className="primary" disabled id="download" type="button">
							Download forge.json
						</button>
						<button
							aria-describedby="share-info"
							className="secondary"
							disabled
							id="share"
							type="button"
						>
							Share Stack Link
						</button>
					</div>
					<p id="share-info">
						The link includes stack choices and ports. It leaves out project,
						recipe and app names, the slug and the path.
					</p>
					<p id="share-status" role="status" />
					<input
						aria-label="Stack link"
						hidden
						id="share-link"
						readOnly
						type="url"
					/>
					<details>
						<summary>View forge.json</summary>
						<pre />
					</details>
					<button className="quiet" id="reset-stack" type="button">
						Reset to defaults
					</button>
					<noscript>
						<p>Enable JavaScript to build your stack.</p>
					</noscript>
				</section>
			</BuilderForm>
		</div>
	);
}
