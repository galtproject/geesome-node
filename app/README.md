# GeeSome Node · Backend architecture

What happens when you edit a public post? GeeSome saves its new manifest, then
gives other modules a chance to act. A federated blog can notify followers.
A group with automatic pinning can keep a copy on IPFS. Neither feature needs
its own branch in the post editor.

Scheduling that same content for several social accounts takes a different path.
Each destination gets a job with its own status and execution time.

[![Two paths through GeeSome Node. Public manifest updates trigger hooks. Scheduled posts create jobs for a server worker or a client on the owner’s device.](./architecture.svg)](./architecture.svg)

Solid arrows show calls within the application. Dashed arrows show work that
an executor can claim later. [Open the full diagram](./architecture.svg).

[Application entry point](./index.ts) · [Configuration](./config.ts) ·
[TypeScript contract](./interface.ts) · [Module directory](../docs/modules.md)

## Follow a public post

1. **Save the manifest.** In [group](./modules/group/index.ts), find
   `updatePostManifest`. It builds a snapshot of the post via
   [entityJsonManifest](./modules/entityJsonManifest/index.ts), saves it to
   [storage](./modules/storage/index.ts) and updates the post and group directories.
2. **Choose a hook.** [privateGroup](./modules/privateGroup/index.ts) distinguishes
   public and private updates. For a public group the call below resolves to
   `afterPostManifestUpdate`.

   ```ts
   const hookName = getPostManifestHook(app, post.group);
   await app.callHook('group', hookName, [userId, post.id]);
   ```

3. **Let each integration decide.** [activityPub](./modules/activityPub/index.ts)
   checks whether federation is enabled and the post is eligible before queuing
   deliveries. [pin](./modules/pin/index.ts) looks up the group's auto-pin accounts,
   skips objects already pinned and queues actions through
   [autoActions](./modules/autoActions/index.ts).

The runtime awaits handlers in configuration order and skips the caller.
If a handler throws, later handlers can be skipped. The group module logs the
error after the manifest update. A saved manifest alone cannot tell you whether
a remote server received the post.

### The same pattern on upload

When [content](./modules/content/index.ts) creates a record, it calls
`afterContentAdding`. [fileCatalog](./modules/fileCatalog/index.ts) checks
permissions and the `skipFileCatalog` option before adding the file.
[pin](./modules/pin/index.ts) checks the user's auto-pin settings separately.
This lets a publication store its text as content without adding a text file
to the author's catalog.

## Schedule a post for several accounts

Suppose an author selects a locally connected account and a server-managed one.
The [compose endpoint](./modules/socNetPublishing/api.ts) accepts the request.
For a new post, the [outbox](./modules/socNetPublishing/outbox.ts) inserts the
private source post and both destination jobs in the same database transaction.

| Execution mode | Who picks up the job? | Where does it go? |
| --- | --- | --- |
| `client` | [GeeSome Client claims a job](./modules/socNetPublishing/api.ts) with its dedicated key | A local account whose credentials stay on the device |
| `server` | The [server worker](./modules/socNetPublishing/serverPublisher.ts) | A provider API using a server-managed account |
| `native` | The same server worker | A public GeeSome group |

The server job can finish while the owner's device is offline. The client job
remains separate. [Read about destination ownership and recovery](./modules/socNetPublishing/docs/overview.md).

## How modules fit together

[The process entry point](../index.ts) creates the application and registers
shutdown handling. [Configuration](./config.ts) supplies an ordered list of
modules from the default packs or the `MODULES` environment variable.
[Application bootstrap](./index.ts) loads each factory and stores its result
in `app.ms`, the shared registry.

Look at the first lines of [socNetPublishing](./modules/socNetPublishing/index.ts).

```ts
app.checkModules(['api', 'database', 'group', 'asset']);
```

Each dependency must already be in the registry. Moving `group` after
`socNetPublishing` causes startup to fail with `module_not_defined:group`.
The explicit order makes startup predictable and leaves dependency ordering
to the operator. Once the check passes, the factory initializes its models,
registers routes and configures the background worker.

### When startup fails

If a factory fails, the runtime stops initialized modules and preserves the
original error. Shutdown closes `gateway` and `api` first, then stops the
remaining features in reverse order, keeping the database available until last.

[Bootstrap tests](../test/appBootstrapUnit.test.ts) exercise partial startup,
cleanup failures and compatibility with the former `localClient` name.
[Storage lifecycle tests](../test/storageAdmissionLifecycle.test.ts) cover
in-flight writes and shutdown.

## Explore further

- [Static site generation](./modules/staticSiteGenerator/index.ts) — follow
  `generateGroupSite` from group content to a directory in storage.
- [Module guides](../docs/modules.md) — find the implementation notes for each feature.
- [Project README](../README.MD) — set up and run a node.
