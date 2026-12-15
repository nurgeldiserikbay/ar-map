using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;

namespace ArMapSample.Editor
{
    /// <summary>
    /// Builds the phone test APK (Android, arm64-v8a, IL2CPP): a scene with only <see cref="PhoneTest"/> on a
    /// GameObject next to the main camera, made here so no scene asset has to live in git. CI
    /// (.github/workflows/phone-test-apk.yml, game-ci/unity-builder buildMethod) calls <see cref="Build"/>; the output
    /// path comes from -customBuildPath (default Builds/armap-phone-test.apk). Locally: menu AR Map → Build phone test APK.
    /// The native tracker (libar_map_core.so) must be in the package's Plugins/Android/arm64-v8a, as CI puts it.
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

        private static string Arg(string name)
        {
            var a = Environment.GetCommandLineArgs();
            for (int i = 0; i < a.Length - 1; i++) if (a[i] == name) return a[i + 1];
            return null;
        }
    }
}
