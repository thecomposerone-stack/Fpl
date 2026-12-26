import java.util.Properties

plugins {
    id("com.android.application")
}

val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = Properties().apply {
    if (keystorePropsFile.exists()) {
        keystorePropsFile.inputStream().use { load(it) }
    }
}

val releaseVersionCode = (System.getenv("ANDROID_VERSION_CODE")?.toIntOrNull() ?: 2)
val releaseVersionName = (System.getenv("ANDROID_VERSION_NAME")?.takeIf { it.isNotBlank() } ?: "1.0.2")
val defaultApiBaseUrl = (System.getenv("FPL_API_BASE_URL") ?: "").trim().replace("\"", "\\\"")
val fplAppVariant = (System.getenv("FPL_APP_VARIANT") ?: "public").trim().lowercase()
val isDevVariant = fplAppVariant == "dev"
val resolvedAppName = if (isDevVariant) "FPL edge dev" else "FPL edge"

android {
    namespace = "com.fpledge.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.fpledge.app"
        if (isDevVariant) {
            applicationIdSuffix = ".dev"
        }
        minSdk = 24
        targetSdk = 35
        versionCode = releaseVersionCode
        versionName = if (isDevVariant) "$releaseVersionName-dev" else releaseVersionName
        resValue("string", "app_name", resolvedAppName)
        buildConfigField("String", "DEFAULT_API_BASE_URL", "\"$defaultApiBaseUrl\"")
        buildConfigField("String", "APP_VARIANT", "\"$fplAppVariant\"")
    }

    signingConfigs {
        create("release") {
            val storeFilePath = System.getenv("ANDROID_KEYSTORE_PATH")
                ?: keystoreProps.getProperty("storeFile")
            if (!storeFilePath.isNullOrBlank() && file(storeFilePath).exists()) {
                storeFile = file(storeFilePath)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                    ?: keystoreProps.getProperty("storePassword", "fpledge2026")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                    ?: keystoreProps.getProperty("keyAlias", "fpledge")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
                    ?: keystoreProps.getProperty("keyPassword", "fpledge2026")
            }
        }
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
        }
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            val releaseSign = signingConfigs.findByName("release")
            signingConfig = if (releaseSign?.storeFile != null) {
                releaseSign
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = true
    }

    packaging {
        resources {
            excludes += setOf("/META-INF/{AL2.0,LGPL2.1}")
        }
    }
}

dependencies {
    // Zero external third-party libraries: pure Android SDK only
}
