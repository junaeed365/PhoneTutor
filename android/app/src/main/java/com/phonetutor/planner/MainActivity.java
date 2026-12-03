package com.phonetutor.planner;

import android.Manifest;
import android.accounts.Account;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.annotation.SuppressLint;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.window.OnBackInvokedDispatcher;

import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.auth.api.identity.RevokeAccessRequest;
import com.google.android.gms.common.api.Scope;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;

import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int PICK = 201, AUTHORIZE = 202, NOTIFICATIONS = 203, ACCOUNT = 204;
    private static final List<Scope> SCOPES = Arrays.asList(
        new Scope("https://www.googleapis.com/auth/classroom.courses.readonly"),
        new Scope("https://www.googleapis.com/auth/classroom.coursework.me.readonly"),
        new Scope("https://www.googleapis.com/auth/classroom.announcements.readonly"));
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private WebView web;
    private KeyVault vault;
    private PlannerStore plannerStore;
    private String pickId, connectId, reminderId;
    private boolean pickingSyllabus;
    private JSONArray deferredReminders;
    private boolean explicitPermission;
    private int dataGeneration;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        vault = new KeyVault(this);
        plannerStore = new PlannerStore(this);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(251, 250, 246));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setBlockNetworkLoads(true);
        CookieManager.getInstance().setAcceptCookie(false);
        web.setWebViewClient(new LocalPage(this));
        web.addJavascriptInterface(new Bridge(), "PhoneTutorAndroid");
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.rgb(251, 250, 246));
        frame.addView(web, FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(frame);
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
            OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        web.loadUrl(LocalPage.START);
    }

    // Android 13+ uses the OnBackInvokedDispatcher registered in onCreate.
    @SuppressLint("GestureBackNavigation")
    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() { back(); }
    private void back() {
        web.evaluateJavascript("!!(window.PhoneTutorBack && window.PhoneTutorBack())", result -> {
            if (!"true".equals(result)) moveTaskToBack(true);
        });
    }

    @Override protected void onDestroy() {
        worker.shutdownNow();
        web.removeJavascriptInterface("PhoneTutorAndroid");
        web.destroy();
        super.onDestroy();
    }

    private final class Bridge {
        @JavascriptInterface public String readPlannerState() { return plannerStore.read(); }
        @JavascriptInterface public boolean writePlannerState(String value) { return plannerStore.write(value); }

        @JavascriptInterface public void postMessage(String raw) {
            if (raw == null || raw.length() > 8 * 1024 * 1024) return;
            // JSON decoding may involve several MB of document data. The bridge thread is off the UI thread.
            try {
                JSONObject message = new JSONObject(raw);
                String id = message.getString("id");
                String action = message.getString("action");
                JSONObject payload = message.optJSONObject("payload");
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    try { dispatch(id, action, payload == null ? new JSONObject() : payload); }
                    catch (Exception e) { fail(id, e); }
                });
            } catch (Exception ignored) { /* a malformed envelope has no valid request ID */ }
        }
    }

    private void dispatch(String id, String action, JSONObject payload) throws Exception {
        switch (action) {
            case "getSecret" -> {
                String key = payload.getString("key");
                if (!key.equals("aiKey") && !key.equals("classroomToken")) throw new IllegalArgumentException("Unknown setting.");
                async(id, () -> !vault.get(key).isEmpty());
            }
            case "setSecret" -> {
                if (!"aiKey".equals(payload.getString("key"))) throw new IllegalArgumentException("Unknown setting.");
                String value = payload.optString("value", "").trim();
                if (value.length() > 4096 || value.contains("\n") || value.contains("\r")) throw new IllegalArgumentException("Enter a valid API key.");
                async(id, () -> { vault.put("aiKey", value); return true; });
            }
            case "request" -> async(id, () -> Api.request(payload, vault));
            case "reportContent" -> async(id, () -> {
                Api.reportContent(payload);
                return true;
            });
            case "pickFile" -> {
                if (pickId != null) throw new IllegalStateException("A file picker is already open.");
                pickingSyllabus = "syllabus".equals(payload.getString("kind"));
                startActivityForResult(Documents.picker(pickingSyllabus), PICK);
                pickId = id;
            }
            case "deleteFile" -> async(id, () -> {
                Documents.release(this, payload.getString("uri"));
                return true;
            });
            case "openFile" -> {
                startActivity(Documents.open(this, payload.getString("uri")));
                reply(id, true, true);
            }
            case "openLink" -> {
                Uri uri = Uri.parse(payload.getString("url"));
                if (!("https".equals(uri.getScheme()) || "http".equals(uri.getScheme())) || uri.getHost() == null || uri.getUserInfo() != null)
                    throw new IllegalArgumentException("Enter a web link beginning with https:// or http://.");
                startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
                reply(id, true, true);
            }
            case "classroomConnect" -> connect(id);
            case "classroomDisconnect" -> disconnect(id, false);
            case "reminders" -> reminders(id, payload.getJSONArray("items"), payload.optBoolean("requestPermission", false));
            case "clearData" -> disconnect(id, true);
            default -> throw new IllegalArgumentException("Unknown app action.");
        }
    }

    private void reminders(String id, JSONArray items, boolean prompt) throws Exception {
        if (reminderId != null) {
            // Keep the newest schedule if another edit arrives while the permission sheet is up.
            reply(reminderId, true, false);
            reminderId = id;
            explicitPermission = prompt;
            deferredReminders = items;
            return;
        }
        if (prompt && Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            reminderId = id;
            explicitPermission = prompt;
            deferredReminders = items;
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS);
            return;
        }
        applyReminders(id, items, prompt);
    }

    private void applyReminders(String id, JSONArray items, boolean prompt) throws Exception {
        boolean granted = StudyReminders.allowed(this);
        StudyReminders.replace(this, granted ? items : new JSONArray());
        reply(id, true, granted || (!prompt && items.length() == 0));
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != NOTIFICATIONS || reminderId == null) return;
        String id = reminderId;
        reminderId = null;
        try { applyReminders(id, deferredReminders, explicitPermission); } catch (Exception e) { fail(id, e); }
        deferredReminders = null;
    }

    private void connect(String id) {
        if (connectId != null) { reply(id, false, "Google sign-in is already open."); return; }
        connectId = id;
        try {
            String previous = vault.get("googleAccount");
            if (!previous.isEmpty()) {
                authorizeAccount(id, new Account(previous, "com.google"));
                return;
            }
            chooseAccount();
        } catch (Exception error) {
            connectId = null;
            fail(id, error);
        }
    }

    private void chooseAccount() {
        Intent picker = android.accounts.AccountManager.newChooseAccountIntent(
            null, null, new String[]{"com.google"}, null, null, null, null);
        startActivityForResult(picker, ACCOUNT);
    }

    private void authorizeAccount(String id, Account account) {
        int generation = dataGeneration;
        AuthorizationRequest request = AuthorizationRequest.builder().setAccount(account).setRequestedScopes(SCOPES).build();
        Identity.getAuthorizationClient(this).authorize(request)
            .addOnSuccessListener(result -> {
                if (isDestroyed() || generation != dataGeneration || !id.equals(connectId)) return;
                try {
                    if (result.hasResolution() && result.getPendingIntent() != null)
                        startIntentSenderForResult(result.getPendingIntent().getIntentSender(), AUTHORIZE, null, 0, 0, 0);
                    else authorized(id, result);
                } catch (Exception e) { connectId = null; fail(id, e); }
            })
            .addOnFailureListener(e -> {
                if (isDestroyed() || generation != dataGeneration || !id.equals(connectId)) return;
                connectId = null;
                reply(id, false, authorizationError(e));
            });
    }

    @SuppressWarnings("deprecation")
    private String authorizationError(Exception error) {
        if (error instanceof ApiException apiError) {
            return switch (apiError.getStatusCode()) {
                case CommonStatusCodes.DEVELOPER_ERROR ->
                    "Google rejected this app’s OAuth setup. Register package com.phonetutor.planner and this build’s signing SHA-1 in Google Cloud, enable the Classroom API, then reinstall the registered build.";
                case CommonStatusCodes.API_NOT_CONNECTED ->
                    "Google Play services could not connect. Update Google Play services or try on an Android device with Google Play Store installed.";
                case CommonStatusCodes.NETWORK_ERROR ->
                    "Google sign-in could not reach Google. Check your internet connection and try again.";
                case CommonStatusCodes.SIGN_IN_REQUIRED ->
                    "Choose a Google account on this device, then try connecting Classroom again.";
                case CommonStatusCodes.CANCELED ->
                    "Google sign-in was canceled. Choose an account and allow the requested Classroom read access.";
                default -> "Google sign-in failed (code " + apiError.getStatusCode() +
                    "). Check the app’s Google Cloud OAuth setup and try again.";
            };
        }
        return "Google sign-in could not complete. Check Google Play services and the app’s OAuth setup, then try again.";
    }

    private void authorized(String id, AuthorizationResult result) {
        connectId = null;
        String token = result.getAccessToken();
        for (Scope scope : SCOPES) {
            if (!result.getGrantedScopes().contains(scope.getScopeUri())) { reply(id, false, "Grant read access to courses, coursework and announcements."); return; }
        }
        if (token == null || token.isEmpty()) { reply(id, false, "Google did not return an access token."); return; }
        Account account = result.toGoogleSignInAccount() == null ? null : result.toGoogleSignInAccount().getAccount();
        async(id, () -> {
            vault.put("googleAccount", account == null ? "" : account.name);
            vault.put("classroomToken", token);
            return true;
        });
    }

    private void disconnect(String id, boolean erase) throws Exception {
        dataGeneration++;
        if (connectId != null) { reply(connectId, false, "Google sign-in was canceled."); connectId = null; }
        if (erase) {
            if (reminderId != null) { reply(reminderId, true, false); reminderId = null; deferredReminders = null; }
            if (pickId != null) { reply(pickId, false, "File selection was canceled."); pickId = null; }
            plannerStore.clear();
            StudyReminders.replace(this, new JSONArray());
            getSystemService(NotificationManager.class).cancelAll();
            Documents.clear(this);
        }
        async(id, () -> {
            String account = vault.get("googleAccount");
            String token = vault.get("classroomToken");
            if (erase) vault.clear();
            else { vault.put("classroomToken", ""); vault.put("googleAccount", ""); }
            try {
                if (!account.isEmpty()) {
                    RevokeAccessRequest revoke = RevokeAccessRequest.builder().setAccount(new Account(account, "com.google")).setScopes(SCOPES).build();
                    com.google.android.gms.tasks.Tasks.await(Identity.getAuthorizationClient(this).revokeAccess(revoke),
                        15, java.util.concurrent.TimeUnit.SECONDS);
                } else if (!token.isEmpty()) {
                    Api.revokeGoogleToken(token);
                }
            } catch (Exception error) {
                if (!erase) throw new IllegalStateException("Disconnected on this device. Remove PhoneTutor from your Google Account’s third-party access to revoke the online grant.");
            }
            return true;
        });
    }

    @Override protected void onActivityResult(int code, int status, Intent data) {
        super.onActivityResult(code, status, data);
        if (code == ACCOUNT && connectId != null) {
            String id = connectId;
            String name = data == null ? null : data.getStringExtra(android.accounts.AccountManager.KEY_ACCOUNT_NAME);
            if (status == RESULT_OK && name != null && !name.isEmpty()) {
                try { authorizeAccount(id, new Account(name, "com.google")); }
                catch (Exception error) { connectId = null; fail(id, error); }
            } else {
                connectId = null;
                reply(id, false, "No Google account was selected. Add or choose a Google account on this device and retry.");
            }
            return;
        }
        if (code == PICK && pickId != null) {
            String id = pickId;
            pickId = null;
            if (status != RESULT_OK || data == null) { reply(id, false, "File selection was canceled."); return; }
            boolean syllabus = pickingSyllabus;
            async(id, () -> Documents.selected(this, data.getData(), syllabus));
        } else if (code == AUTHORIZE && connectId != null) {
            String id = connectId;
            connectId = null;
            if (data == null) { reply(id, false, "Google did not return an authorization response."); return; }
            try {
                authorized(id, Identity.getAuthorizationClient(this).getAuthorizationResultFromIntent(data));
            } catch (Exception e) {
                if (status == RESULT_CANCELED && e instanceof ApiException apiError &&
                    apiError.getStatusCode() == CommonStatusCodes.CANCELED) {
                    reply(id, false, "Google sign-in was canceled. Choose an account and allow PhoneTutor to read your Classroom courses, coursework and announcements.");
                } else {
                    reply(id, false, authorizationError(e));
                }
            }
        }
    }

    private interface Work { Object run() throws Exception; }

    private void async(String id, Work work) {
        worker.execute(() -> {
            try { Object value = work.run(); reply(id, true, value); } catch (Exception e) { fail(id, e); }
        });
    }

    private void fail(String id, Exception e) {
        String message;
        if (e instanceof android.content.ActivityNotFoundException) message = "Install an app that can open this item.";
        else if (e instanceof java.io.IOException) message = "Unable to read the file or reach the service. Check access and try again.";
        else if (e instanceof IllegalArgumentException || e instanceof IllegalStateException) message = e.getMessage();
        else message = "The request could not be completed. Please try again.";
        reply(id, false, message == null ? "The action could not be completed." : message);
    }

    private void reply(String id, boolean ok, Object value) {
        try {
            JSONObject result = new JSONObject().put("id", id).put("ok", ok).put(ok ? "value" : "error", value);
            String js = "window.PhoneTutorReceive && window.PhoneTutorReceive(JSON.parse(" + JSONObject.quote(result.toString()) + "))";
            runOnUiThread(() -> { if (!isFinishing() && !isDestroyed()) web.evaluateJavascript(js, null); });
        } catch (Exception ignored) { /* Only JSON-compatible values are returned by the bridge. */ }
    }
}
