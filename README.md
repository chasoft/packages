# chasoft/packages

Public packages by [chasoft](https://github.com/chasoft), published to npm under the `@startdoing` scope.

| Package                                                   | Description                                                                                   |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [`@startdoing/markdown-editor`](packages/markdown-editor) | Svelte 5 Markdown editor (Carta) with opt-in features, a storage adapter and server handlers. |

## Development

Requires [Bun](https://bun.sh) 1.x and Node 20+.

```sh
bun install
bash scripts/verify.sh   # lint, typecheck, unit tests, build, example e2e, pack check
```

## Releasing

Each package keeps its own `CHANGELOG.md`. To release, bump `version` in the package's
`package.json`, add a changelog entry and merge to `main`. The release workflow publishes
every package whose version is not on npm yet (public, with provenance).

## License

MIT © Brian Cao
