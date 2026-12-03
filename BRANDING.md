# egomemo branding

The egomemo name and the official icon under `build/egomemo.icon/` identify the
official releases by [@seiyaosawa](https://github.com/seiyaosawa). The source-code
license does not grant rights to the name or official icon as branding for your
own application. Referencing egomemo for attribution or to describe a fork is
fine; please do not imply endorsement or official status.

Before distributing a modified build, pick a distinct name and icon, and replace
the corresponding `productName`, `appId`, and `mac.icon` values in
`electron-builder.yml`. You can remove `mac.icon` to use the packager's default
icon, or give it your own icon. Retain the applicable copyright and license
notices.
