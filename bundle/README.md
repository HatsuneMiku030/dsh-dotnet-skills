# .NET skills

Installs the .NET team's agent skills from
[github.com/dotnet/skills](https://github.com/dotnet/skills) into DeepSeek
Harness, and manages them from a page in the sidebar.

## Screenshots

![侧栏管理页：上游分组、安装状态与一键更新](https://raw.githubusercontent.com/HatsuneMiku030/dsh-dotnet-skills/main/docs/manager-page.png)

![分组展开后的子技能列表（中文说明 + English 原文）](https://raw.githubusercontent.com/HatsuneMiku030/dsh-dotnet-skills/main/docs/manager-skills.png)

## Installing

- **npm package (recommended)**: **Plugins → Add plugin** and enter `@hatsunemiku030/dsh-dotnet-skills`, or run
  `dsh plugin --profile desktop add @hatsunemiku030/dsh-dotnet-skills`. Enable the row and
  refresh the page.
- **from a checkout or a release zip**: **Plugins → Add plugin → the `bundle` folder**. A local
  install links the checkout, so keep the folder where it is.
- Requirements: a DeepSeek Harness build that satisfies `engines.dsh`
  (`>=0.2.0-0 <0.3.0-0`; developed against `0.2.2-rc.5`).

## What it does

Upstream publishes each group as a **plugin**: a `plugin.json` manifest, a C#
language-server declaration, Copilot agent files, and a `skills/` directory of
`SKILL.md` folders. DeepSeek Harness has no plugin layer to install that into, so
this bundle strips the shell and keeps only the skills:

1. It asks the GitHub API which commit `main` is at, then downloads that commit's
   archive over HTTPS — no git, no cloning.
2. It derives a catalog from the archive: the upstream plugin groups and skills, their
   versions and descriptions, plus a content digest per group so an update can be
   detected precisely.
3. It writes the skills you install as ordinary folders under
   `<DeepSeek Harness home>/skills/<skill name>/`, which is the user skills root
   the shipped `skill-filesystem` provider already scans.

Because the skills land in a normal skills root, every workspace and every
conversation sees them, and their `references/`, `scripts/`, and other adjacent
files resolve exactly as upstream intends. No custom skill provider is involved.

## Per-conversation activation

Installed is not the same as active. Publishing belongs to the **Skills 管理**
bundle (`dsh-skills-manager`): it reads this plugin's skill directory and decides
per conversation what reaches the model, with its own tree, scope, and composer
picker. This plugin registers no skill provider, so nothing here is published
twice. Disabling the .NET group there removes these skills from every
conversation without uninstalling anything.

## The sidebar page

The plugin contributes a stacked-plates icon to the left sidebar. It opens a
manager page that lists every upstream group with its version, description, skill
count, and state — installed, up to date, or update available — and offers
install, update, remove, refresh, and install-everything actions. The page is a
static document served by the plugin's Host half at `/dotnet-skills/`, rendered in
an iframe so it shares the app's design tokens and light/dark theme.

Each group row shows a Chinese label and description above the upstream English
one, and a `子技能 N` control that expands the group into its sub-skills — one row
per skill with its name, Chinese gloss, English summary, and a `仅参考` tag for
skills upstream marks as non-invocable.

## Chinese descriptions

Upstream ships English only, so `data/zh.json` carries hand-written Chinese
glosses: a label and description per group, and one sentence per skill. The file
is keyed by upstream id and skill name, which means an upstream update never
invalidates it unless something is actually renamed. A missing entry falls back
to the English text, and the page footer reports coverage
(`中文说明：分组与技能的翻译覆盖率`). When an upstream commit adds a skill,
`test/source.mjs` fails on the missing gloss — that failure is the reminder to
translate it.

The same operations are available to the agent as the `dotnet_skills` tool.

### Installed skill descriptions

Installing also rewrites the `description:` in every installed `SKILL.md` to its
Chinese gloss, so the DeepSeek Harness skill catalog itself reads Chinese, not
just this page. Only the frontmatter description changes: the instruction body is
written byte-for-byte as upstream shipped it, because it carries commands, flags,
paths, and code. The rewrite re-parses its own output before accepting it, so a
document it cannot handle keeps the English text rather than becoming unreadable.

The gain is large: the whole skill set cost roughly 72,000 characters of English
descriptions in each session's catalog, and about 10,300 in Chinese — roughly 18k
tokens down to 6.5k. Set `translateDescriptions: false` on the row to keep the
upstream English text instead.

The tradeoff is fidelity of the trigger text: the upstream descriptions carry long
"USE FOR / DO NOT USE FOR" lists that disambiguate similar skills, and a
one-sentence gloss drops most of that. To recover the part that matters, the most confusable skills
— the ones upstream's own `DO NOT USE … (use X)` cross-references show to be most
confusable — carry an appended `不适用于…` clause naming the sibling that owns the
other job. Those clauses live in `docs/zh-clauses.json` next to the package and are
merged into `data/zh.json`. The manager page still keeps both texts side by side,
and the archive cache retains the original documents.

## HTTP API

The page talks to the Host half under `/dotnet-skills`:

| Request | Behavior |
| --- | --- |
| `GET api/state` | The state document itself (sources, storage, summary, plugins, last error). |
| `POST api/refresh` `{}` | Re-checks upstream; wraps its answer as `{ ok, state }`. |
| `POST api/install` `{ ids }` | Installs or updates those groups; `{ ok, results, state }`. |
| `POST api/remove` `{ ids }` | Removes them; `{ ok, results, state }`. |

Every mutation answers with the same envelope: `{ ok, error?, results?, state }`,
so the page always has a fresh snapshot to render. Mutations are serialized —
a second one while the first runs is rejected with `409`. POST bodies must be
JSON from the same origin.

## Storage

| Path | Contents |
| --- | --- |
| `<dsh home>/dotnet-skills/skills/<skill>` | Installed skills, published per conversation by this plugin. |
| `<dsh home>/dotnet-skills/catalog.json` | Derived upstream catalog: commit, groups, skills, digests. |
| `<dsh home>/dotnet-skills/state.json` | Which groups are installed and which skill folders they own. |
| `<dsh home>/dotnet-skills/cache/<commit>.tar.gz` | The upstream archive, cached per commit. |

`<dsh home>` is `$DSH_HOME`, or `~/.dsh` when unset.

An explicit refresh costs one GitHub API call when the upstream commit has not
moved; the archive is only downloaded for a commit the catalog does not already
describe. Set `GH_TOKEN` to raise the unauthenticated API rate limit.

## Configuration

The Loader row is `dotnet-skills`:

| Key | Default | Meaning |
| --- | --- | --- |
| `branch` | `main` | Upstream branch to track. |
| `autoCheckHours` | `24` | Refresh the catalog at startup when it is older than this. `0` disables the automatic check. |
| `translateDescriptions` | `true` | Rewrite installed skill descriptions to Chinese; `false` keeps upstream English. |

## Fidelity to upstream

- `disable-model-invocation` and `user-invocable` are honored by the shipped
  filesystem provider, so the four reference-only skills upstream marks as
  non-invocable stay that way.
- The Copilot `.agent.md` custom agents and the `.lsp.json` C# language-server
  declarations are dropped, because DeepSeek Harness has no surface for them. The
  `dotnet` group's `csharp-expert` skill still routes C# work, just without the
  language-server integration.

## Turning it off

Disabling the bundle removes the sidebar page and the `dotnet_skills` tool. The
installed skills stay in the user skills root and keep working, which is
deliberate: they are plain skill folders, not plugin state. Remove them from the
page first if you want them gone.
