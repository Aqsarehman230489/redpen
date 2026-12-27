# Put RedPen online for free (no card)

Checked in December 2026. Free plans change often, so check the host's own page if a step looks different.

| Option | Card | Always reachable | Limits |
|---|---|---|---|
| A. SnapDeploy | No (but its automatic check blocked RedPen on 27 Dec 2026, no reason given) | Yes, sleeps after 15 min, wakes in about a minute | 512 MB, 1/4 CPU, 100 running hours a month, files cleared when it sleeps |
| B. Back4app Containers | No | Yes | 256 MB, 1/4 CPU: set `REDPEN_DEMO_WORKERS=2` |
| C. Railway | No, but new or quiet GitHub accounts get a "Limited Trial" that cannot deploy code | Sleeps when idle | $1 of usage a month after a 30 day trial |
| C. Your laptop + Cloudflare tunnel | No account at all | Only while your laptop runs it | Full speed of your laptop |

On a 256 MB server also set `REDPEN_DEMO_WORKERS=2`.

Always turn on **public demo mode** (`REDPEN_DEMO=1`) on a copy strangers can reach. It locks the AI settings (no one can swap your key or make the server call another address), keeps jobs to at most 4 workers and 2 threads so a small server does not run out of memory, and shows a banner telling visitors not to upload real student papers.

## Azure for Students (no card, school email): what RedPen uses

Live since 27 December 2026 at https://redpen.happybay-65162983.eastasia.azurecontainerapps.io (region East Asia, the student subscription only allows a few regions). All five CPU engines marked the 12 sample sheets there.

GitHub builds and tests the image on every push and publishes it as `ghcr.io/aqsarehman230489/redpen:latest` (public). Azure Container Apps runs that image, so nothing is built inside Azure (student subscriptions often cannot build images).

In the Azure portal open Cloud Shell (Bash, no storage account) and run:

```bash
az provider register -n Microsoft.App --wait
az provider register -n Microsoft.OperationalInsights --wait
az group create -n redpen -l <an allowed region>
az containerapp env create -n redpen-env -g redpen -l <the same region> --logs-destination none
az containerapp create -n redpen -g redpen --environment redpen-env \
  --image ghcr.io/aqsarehman230489/redpen:latest --target-port 8000 --ingress external \
  --cpu 0.5 --memory 1.0Gi --min-replicas 0 --max-replicas 1 \
  --env-vars REDPEN_DEMO=1 REDPEN_AI_PROVIDER=gemini \
  --query properties.configuration.ingress.fqdn -o tsv
```

It prints the address. With 0 minimum replicas it sleeps when nobody uses it (the first visit takes a few seconds to wake it), which keeps it inside Azure's free monthly allowance. A Gemini key can be added later with `az containerapp secret set` and `--secrets`/`secretref:`.

To update after a new push: `az containerapp update -n redpen -g redpen --image ghcr.io/aqsarehman230489/redpen:latest`.

## A. SnapDeploy (from the GitHub repo)

1. Go to snapdeploy.dev and sign up with GitHub. It asks to see your repositories: allow it for `redpen`.
2. Create a new container from a GitHub repository, pick `Aqsarehman230489/redpen`, branch `main`. It finds the `Dockerfile` by itself.
3. Size: the free Small container.
4. Environment variables:
   - `REDPEN_DEMO` = `1`
   - `REDPEN_AI_PROVIDER` = `gemini`
   - `GEMINI_API_KEY` = your free key from aistudio.google.com/apikey (optional: only photo quizzes need it; answer sheet quizzes work without it). A free key with no billing can never charge you; visitors only use up its free daily limit.
5. Deploy. The first build takes about 5 to 15 minutes. The app reads the `PORT` the host gives it.
6. Open the address it gives you, click **Try a sample**, then mark the 12 sample sheets.

What to expect on the free plan: a quarter of a CPU, so the engines are slower than on a laptop and the speedups do not show there (use the Performance Lab on a laptop, or the Colab results, for real numbers). Everything uploaded is cleared each time it sleeps.

## B. Railway

Sign in with GitHub at railway.com, New Project, Deploy from GitHub repo, pick `redpen`. Add the same variables as above. If it says "Limited Trial", your GitHub account was not verified and Railway will not deploy code without a paid plan; use A or C instead.

## C. Your laptop, shared with a link (good for a demo day)

In Ubuntu, once:

```bash
curl -L -o cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
sudo dpkg -i cloudflared.deb
```

Each time, in one Ubuntu window:

```bash
cd ~/redpen
REDPEN_DEMO=1 bash start.sh
```

and in a second Ubuntu window:

```bash
cloudflared tunnel --url http://127.0.0.1:8000
```

It prints an address like `https://some-words.trycloudflare.com`. Anyone can open it while both windows stay open. The address changes every time you start the tunnel.

## Make the GitHub repo public

GitHub, the `redpen` repo, **Settings**, scroll to **Danger Zone**, **Change visibility**, **Make public**. Nothing secret is in the repo: keys are typed into the app or set on the host, never committed.
