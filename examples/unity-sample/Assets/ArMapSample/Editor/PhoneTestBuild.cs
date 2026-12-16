using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEditor.XR.ARCore;
using UnityEditor.XR.Management;
using UnityEditor.XR.Management.Metadata;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.XR.Management;

namespace ArMapSample.Editor
{
    /// <summary>
    /// Builds the phone test APK (Android, arm64-v8a, IL2CPP): a scene with only <see cref="PhoneTest"/> on a
    /// GameObject next to the main camera, made here so no scene asset has to live in git. CI
    /// (.github/workflows/phone-test-apk.yml, game-ci/unity-builder buildMethod) calls <see cref="Build"/>; the output
    /// path comes from -customBuildPath (default Builds/armap-phone-test.apk). Locally: menu AR Map → Build phone test APK.
    /// The native tracker (libar_map_core.so) must be in the package's Plugins/Android/arm64-v8a, as CI puts it.
    /// ARCore goes in as optional (the APK installs on phones without it) and is not started with the app: the
    /// «Сравнить с ARCore» button starts it (XR settings made here, Assets/XR, not in git).
    /// </summary>
    public static class PhoneTestBuild
    {
        private const string ScenePath = "Assets/ArMapSample/PhoneTest.unity";

        [MenuItem("AR Map/Build phone test APK")]
        public static void Build()
        {
            string output = Arg("-customBuildPath") ?? "Builds/armap-phone-test.apk";
            if (Directory.Exists(output) || !output.EndsWith(".apk", StringComparison.OrdinalIgnoreCase)) output = Path.Combine(output, "armap-phone-test.apk");
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(output)));

            var scene = EditorSceneManager.NewScene(NewSceneSetup.DefaultGameObjects, NewSceneMode.Single);
            new GameObject("AR Map phone test").AddComponent<PhoneTest>();
            EditorSceneManager.SaveScene(scene, ScenePath);

            PlayerSettings.companyName = "AR Map";
            PlayerSettings.productName = "AR Map тест";
            PlayerSettings.SetApplicationIdentifier(UnityEditor.Build.NamedBuildTarget.Android, "com.armap.phonetest");
            PlayerSettings.SetScriptingBackend(UnityEditor.Build.NamedBuildTarget.Android, ScriptingImplementation.IL2CPP);
            PlayerSettings.Android.targetArchitectures = AndroidArchitecture.ARM64;
            PlayerSettings.defaultInterfaceOrientation = UIOrientation.Portrait;
            PlayerSettings.bundleVersion = "0.1";
            string code = Arg("-androidVersionCode");
            if (int.TryParse(code, out int vc) && vc > 0) PlayerSettings.Android.bundleVersionCode = vc;
            EditorUserBuildSettings.buildAppBundle = false;
            SetUpArCore();

            var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = new[] { ScenePath },
                locationPathName = output,
                target = BuildTarget.Android,
                options = BuildOptions.None,
            });
            var s = report.summary;
            Debug.Log($"AR Map phone test APK: {s.result}, {s.totalSize / 1048576.0:F1} MB, {s.totalErrors} errors → {output}");
            if (Application.isBatchMode) EditorApplication.Exit(s.result == BuildResult.Succeeded ? 0 : 1);
        }

        /// <summary>
        /// ARCore loader for Android, not initialised on start (PhoneTest starts it on demand), ARCore optional;
        /// OpenGL ES 3 (ARCore's camera background on the built-in pipeline), Android 7.1+ as ARCore 6.3 needs on
        /// Unity 6.3, and both input back ends (PhoneTest reads the gyroscope through the old Input API).
        /// </summary>
        private static void SetUpArCore()
        {
            const string key = "com.unity.xr.management.loader_settings";
            if (!AssetDatabase.IsValidFolder("Assets/XR")) AssetDatabase.CreateFolder("Assets", "XR");
            if (!EditorBuildSettings.TryGetConfigObject(key, out XRGeneralSettingsPerBuildTarget perTarget) || perTarget == null)
            {
                perTarget = ScriptableObject.CreateInstance<XRGeneralSettingsPerBuildTarget>();
                AssetDatabase.CreateAsset(perTarget, "Assets/XR/XRGeneralSettingsPerBuildTarget.asset");
                EditorBuildSettings.AddConfigObject(key, perTarget, true);
            }
            if (!perTarget.HasManagerSettingsForBuildTarget(BuildTargetGroup.Android)) perTarget.CreateDefaultManagerSettingsForBuildTarget(BuildTargetGroup.Android);
            var general = perTarget.SettingsForBuildTarget(BuildTargetGroup.Android);
            general.InitManagerOnStart = false;
            if (!XRPackageMetadataStore.AssignLoader(general.Manager, "UnityEngine.XR.ARCore.ARCoreLoader", BuildTargetGroup.Android))
                Debug.LogWarning("AR Map phone test: could not assign the ARCore loader (already assigned?)");
            EditorUtility.SetDirty(general);
            EditorUtility.SetDirty(perTarget);

            var arcore = ARCoreSettings.currentSettings;
            if (arcore == null)
            {
                arcore = ScriptableObject.CreateInstance<ARCoreSettings>();
                AssetDatabase.CreateAsset(arcore, "Assets/XR/ARCoreSettings.asset");
                ARCoreSettings.currentSettings = arcore;
            }
            arcore.requirement = ARCoreSettings.Requirement.Optional;
            arcore.depth = ARCoreSettings.Requirement.Optional;
            arcore.ignoreGradleVersion = true;  // its check opens a dialog, which cancels a batch-mode build
            EditorUtility.SetDirty(arcore);

            PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.Android, false);
            PlayerSettings.SetGraphicsAPIs(BuildTarget.Android, new[] { GraphicsDeviceType.OpenGLES3 });
            if (PlayerSettings.Android.minSdkVersion < AndroidSdkVersions.AndroidApiLevel25)
                PlayerSettings.Android.minSdkVersion = AndroidSdkVersions.AndroidApiLevel25;
            var player = AssetDatabase.LoadAllAssetsAtPath("ProjectSettings/ProjectSettings.asset");
            if (player.Length > 0)
            {
                var so = new SerializedObject(player[0]);
                var input = so.FindProperty("activeInputHandler");
                if (input != null && input.intValue != 2) { input.intValue = 2; so.ApplyModifiedPropertiesWithoutUndo(); }
            }
            AssetDatabase.SaveAssets();
        }

        private static string Arg(string name)
        {
            var a = Environment.GetCommandLineArgs();
            for (int i = 0; i < a.Length - 1; i++) if (a[i] == name) return a[i + 1];
            return null;
        }
    }
}
