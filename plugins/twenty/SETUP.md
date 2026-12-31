# Work on the app

Node.js as in `.nvmrc`, Yarn 4, and Twenty's command line:

```bash
npm install -g twenty
yarn install
```

## Checks without a Twenty

```bash
yarn typecheck
yarn lint
yarn test:unit      # against a small local server that answers as docs/contract.md says
twenty app build
```

## Try it in a workspace

Use one that you can throw away. Twenty has a [guide to a local server](https://docs.twenty.com/developers/extend/apps/getting-started/local-server).

```bash
twenty auth login --url http://localhost:2020 --name dev
twenty app apply --create
```

`yarn test` installs the app, checks its fields and takes it out again. It needs `TWENTY_API_URL` and `TWENTY_API_KEY`, and it must never point at a workspace that people use.
