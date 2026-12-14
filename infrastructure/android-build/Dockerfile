# No RUN: even toolchain installation must run inside the bounded supervisor.
FROM node:22-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da
ENV ANDROID_HOME=/opt/android ANDROID_SDK_ROOT=/opt/android JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64
ENV COREPACK_HOME=/opt/corepack
ENV PATH=/opt/android/cmdline-tools/latest/bin:/opt/android/build-tools/37.0.0:/opt/android/platform-tools:/usr/lib/jvm/java-17-openjdk-amd64/bin:$PATH
COPY provision.sh entrypoint.mjs diagnostics.mjs build-settings.mjs java-preflight.mjs sdk-preflight.mjs gradle-failure.mjs ninja-single.sh /opt/unsaid-builder/
CMD ["node", "/opt/unsaid-builder/entrypoint.mjs"]
