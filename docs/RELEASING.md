# Making a release

Pushing a tag does it. [`release.yml`](../.github/workflows/release.yml) builds the program for macOS and Linux, runs `./check.sh` on each, installs the result in both ways, and publishes it on GitHub.

## Once

1. Create an empty public repository named `bloody-vitest` on GitHub.
2. Put its owner where the installer and the README need it. A release refuses to run before that:

   ```sh
   sed -i '' 's#OWNER/bloody-vitest#your-account/bloody-vitest#' install.sh README.md    # on Linux: sed -i
   ```

3. Commit and push:

   ```sh
   git add -A && git commit -m "Bloody Vitest 0.1.0"
   git remote add origin https://github.com/your-account/bloody-vitest.git
   git push -u origin main
   ```

4. Try the workflow without publishing: on GitHub, Actions → Release → Run workflow. It leaves the files of the release as an artifact named `release`.

## Every time

1. Set the version in `src/options.blood` and `package.blood`. They must be the same.
2. Commit, tag and push:

   ```sh
   git tag v0.1.0 && git push origin main v0.1.0
   ```

The `curl` installer takes the latest release, so it works from then on.

## npm

npm only accepts a workflow for a package that exists, so the first version is published by hand. Download `bloody-vitest-0.1.0.tgz` from the release, then:

```sh
npm login --registry=https://registry.npmjs.org/
npm publish ./bloody-vitest-0.1.0.tgz
```

The package names the public registry itself, so another one set on your machine doesn't get it.

After that, let the workflow do it:

1. On npmjs.com, in the package's settings, add a trusted publisher: GitHub Actions, your repository, workflow `release.yml`.
2. On GitHub, under Settings → Secrets and variables → Actions → Variables, set `NPM_PUBLISH` to `true`.

## By hand

`packaging/build.sh DIR` builds what the system it runs on can: both Mac programs on a Mac, its own on Linux. With all four in one folder:

```sh
node packaging/release.mjs programs release    # packs them, with the npm package, NOTICES.txt and SHA256SUMS
packaging/test-install.sh release              # installs them in both ways and runs a test
```

Build the Linux programs on AlmaLinux 8. A program needs at least the glibc it was linked with, and Node 24 itself needs 2.28.
