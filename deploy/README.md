# Deploying LocalMail to Portainer

After the one-time setup, deploying is just merging to `main`:

1. GitHub builds the image, starts it with throwaway data, and checks that sign-in works.
2. It publishes the image to Docker Hub as `latest` and as a dated version such as `2026.12.30-047f4bb`.
3. It writes that version into the `deploy` branch.
4. Portainer checks that branch every few minutes, sees the new version, and redeploys.

Portainer only makes outgoing connections, so nothing on the home network has to be reachable from GitHub. This works in both Portainer Community and Business.

## One-time setup

### 1. Let GitHub publish to Docker Hub

1. In Docker Hub, go to Account settings, then Personal access tokens, and create a token with **Read & Write** access.
2. In GitHub, open [Actions secrets](https://github.com/JahuUK/localmail-client/settings/secrets/actions) and add it as `DOCKERHUB_TOKEN`.
3. Run **Publish image** from the [Actions tab](https://github.com/JahuUK/localmail-client/actions/workflows/publish.yml), or merge something to `main`. When it finishes, a `deploy` branch exists.

### 2. Note two values from the current stack

- **The encryption key**: the `ENCRYPTION_KEY` value in the current stack. If it has none, LocalMail is using the key file in the data volume; enter `use-key-file` in the next step and it will carry on using that file.
- **The volume name**: in Portainer, open the running LocalMail container and find the volume mounted at `/app/data`. It is usually the stack name followed by `_localmail_data`.

A wrong key does not show an error. It shows an empty mailbox. Download a backup first (LocalMail Settings, Backup).

### 3. Create the new stack

Stop the current stack in Portainer, but **do not delete it**. Two copies must not run on the same data, and the old one is the way back if something is wrong.

Then choose Stacks, Add stack, Git repository:

| Setting | Value |
|---|---|
| Name | `localmail-app` (or anything different from the current stack) |
| Repository URL | `https://github.com/JahuUK/localmail-client` |
| Repository reference | `refs/heads/deploy` |
| Compose path | `docker-compose.yml` |
| GitOps updates | On, Polling, `5m` |

Add these environment variables:

| Name | Value |
|---|---|
| `ENCRYPTION_KEY` | The key from step 2 |
| `LOCALMAIL_VOLUME` | The volume name from step 2 |
| `LOCALMAIL_PORT` | Only if it is not `5000` |

Newer Portainer versions ask for the repository URL as a "source" first, and the polling interval can be set there.

Deploy, sign in, and check that the mail is there. If it is not, stop the new stack and start the old one. Once it has run well for a while, remove the old stack but keep its volume.

## Going back to an earlier version

Set `LOCALMAIL_TAG` in the stack's environment variables to an earlier version from [Docker Hub](https://hub.docker.com/r/jahuuk/localmail-app/tags) and redeploy. The stack stays on it until the variable is removed.
