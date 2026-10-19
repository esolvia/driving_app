/**
 * Custom Expo plugin: adds META-INF duplicate-file exclusion rules to
 * android/app/build.gradle so the build doesn't fail with:
 *   "2 files found with path 'META-INF/versions/9/OSGI-INF/MANIFEST.MF'"
 */
const { withAppBuildGradle } = require('@expo/config-plugins');

module.exports = function withAndroidPackaging(config) {
  return withAppBuildGradle(config, (mod) => {
    const gradle = mod.modResults.contents;
    const exclusion = `
    packaging {
        resources {
            excludes += [
                "META-INF/versions/9/OSGI-INF/MANIFEST.MF",
                "META-INF/DEPENDENCIES",
                "META-INF/LICENSE",
                "META-INF/LICENSE.txt",
                "META-INF/NOTICE",
                "META-INF/NOTICE.txt"
            ]
        }
    }`;

    if (gradle.includes('packaging {')) {
      // Already present — don't double-add
      return mod;
    }

    mod.modResults.contents = gradle.replace(
      /^(android\s*\{)/m,
      `$1${exclusion}`
    );
    return mod;
  });
};
