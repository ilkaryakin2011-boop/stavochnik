package local.esportsarena.phone;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.AlertDialog;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewTreeObserver;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import javax.net.ssl.SSLHandshakeException;
import org.json.JSONArray;
import org.json.JSONObject;

public final class ArenaActivity extends Activity {
    private static final int BACKGROUND = R.color.arena_bg;
    private static final int PANEL = R.color.arena_panel;
    private static final int LINE = R.color.arena_border;
    private static final int TEXT = R.color.arena_fg;
    private static final int MUTED = R.color.arena_muted;
    private static final int PRIMARY = R.color.arena_primary_top;
    private static final int INK = R.color.arena_primary_text;
    private static final int CONTROL = R.color.arena_control_fill;
    private static final int SELECTED = R.color.arena_selected_fill;
    private static final int ERROR = R.color.arena_negative;


    private JSONObject snapshot = new JSONObject();
    private LinearLayout body;
    private TextView status;
    private ProgressBar progress;
    private Button primary;
    private EditText address;
    private EditText code;
    private EditText fingerprint;
    private TextView fingerprintLabel;

    private boolean netbird = true;
    private boolean syncing;
    private Typeface regular;
    private Typeface medium;
    private Typeface bold;
    private int entranceMs;
    private int currentPage;

    @Override public void onCreate(Bundle restored) {
        super.onCreate(restored);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        regular = getResources().getFont(R.font.inter);
        medium = Build.VERSION.SDK_INT >= 28 ? Typeface.create(regular, 580, false) : Typeface.create(regular, Typeface.BOLD);
        bold = Build.VERSION.SDK_INT >= 28 ? Typeface.create(regular, 650, false) : medium;
        entranceMs = getResources().getInteger(R.integer.arena_entrance_ms);
        currentPage=Math.max(0,Math.min(3,restored==null?getIntent().getIntExtra("page",0):restored.getInt("page",0)));
        if (restored != null) {
            netbird = restored.getBoolean("netbird", true);
        }
        try { snapshot = SyncStore.read(this); }
        catch (Exception error) { snapshot = new JSONObject(); }
        render(restored == null, null);
    }

    @Override protected void onSaveInstanceState(Bundle state) {

        state.putInt("page",currentPage);
        state.putBoolean("netbird", netbird);
        super.onSaveInstanceState(state);
    }

    private int dp(float value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private int color(int resource) { return getColor(resource); }

    private GradientDrawable shape(int fill, int radius, int stroke) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color(fill));
        shape.setCornerRadius(dp(radius));
        if (stroke != 0) shape.setStroke(dp(1), color(stroke));
        return shape;
    }

    private GradientDrawable gradient(int start, int end, int radius, int edge, GradientDrawable.Orientation orientation) {
        GradientDrawable drawable = new GradientDrawable(orientation, new int[] {color(start), color(end)});
        drawable.setCornerRadius(dp(radius));
        drawable.setStroke(dp(1), color(edge));
        return drawable;
    }

    private LinearLayout column() {
        LinearLayout view = new LinearLayout(this);
        view.setOrientation(LinearLayout.VERTICAL);
        return view;
    }

    private LinearLayout row() {
        LinearLayout view = new LinearLayout(this);
        view.setGravity(Gravity.CENTER_VERTICAL);
        return view;
    }

    private void add(LinearLayout parent, View child, int top) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.topMargin = dp(top);
        parent.addView(child, params);
    }

    private void weighted(LinearLayout parent, View child, int left) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, -2, 1);
        params.leftMargin = dp(left);
        parent.addView(child, params);
    }

    private TextView label(String content, int size, int tone, boolean strong) {
        TextView text = new TextView(this);
        text.setText(content);
        text.setTextSize(size);
        text.setTextColor(color(tone));
        text.setFontFeatureSettings("tnum");
        text.setTypeface(strong ? bold : regular);
        return text;
    }

    private LinearLayout card() {
        LinearLayout view = column();
        view.setBackground(gradient(R.color.arena_panel_top, R.color.arena_panel_bottom, 12, LINE,
            GradientDrawable.Orientation.TL_BR));
        view.setPadding(dp(14), dp(14), dp(14), dp(14));
        return view;
    }

    private RippleDrawable buttonBackground(int fill) {
        GradientDrawable base = fill == PRIMARY
            ? gradient(PRIMARY, R.color.arena_primary_bottom, 7, R.color.arena_primary_edge, GradientDrawable.Orientation.TOP_BOTTOM)
            : shape(fill, 7, fill == CONTROL ? R.color.arena_control_edge : 0);
        return new RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), base, null);
    }

    private Button button(String text, int fill, int labelColor, View.OnClickListener action) {
        Button button = new Button(this);
        button.setText(text);
        button.setTextColor(color(labelColor));
        button.setTextSize(13);
        button.setTypeface(medium);
        button.setAllCaps(false);
        button.setMinHeight(dp(48));
        button.setPadding(dp(12), dp(8), dp(12), dp(8));
        button.setBackground(buttonBackground(fill));
        button.setStateListAnimator(null);
        button.setOnClickListener(action);
        return button;
    }

    private EditText input(String description, String hint, int inputType) {
        EditText field = new EditText(this);
        field.setContentDescription(description);
        field.setHint(hint);
        field.setTextSize(14);
        field.setTextColor(color(TEXT));
        field.setHintTextColor(color(MUTED));
        field.setInputType(inputType);
        field.setTypeface(regular);
        field.setSingleLine(true);
        field.setSaveEnabled(false);
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        field.setMinHeight(dp(52));
        field.setPadding(dp(12), dp(10), dp(12), dp(10));
        field.setBackground(shape(R.color.arena_field_fill, 7, R.color.arena_field_edge));
        return field;
    }

    private void reveal(View view, int delay, int distance) {
        if (!ValueAnimator.areAnimatorsEnabled()) return;
        view.animate().cancel();
        view.setAlpha(.87f);
        view.setTranslationY(dp(distance));
        view.animate().alpha(1f).translationY(0f).setStartDelay(delay).setDuration(entranceMs)
            .setInterpolator(new DecelerateInterpolator()).start();
    }

    private void enter(View view, boolean animate, Runnable afterEntrance) {
        if (!animate || !ValueAnimator.areAnimatorsEnabled()) {
            if (afterEntrance != null) view.post(afterEntrance);
            return;
        }
        view.getViewTreeObserver().addOnPreDrawListener(new ViewTreeObserver.OnPreDrawListener() {
            @Override public boolean onPreDraw() {
                view.getViewTreeObserver().removeOnPreDrawListener(this);
                if (!ValueAnimator.areAnimatorsEnabled()) {
                    if (afterEntrance != null) view.post(afterEntrance);
                    return true;
                }
                view.setAlpha(.9f);
                view.setTranslationY(dp(4));
                view.animate().alpha(1f).translationY(0f).setStartDelay(0).setDuration(800)
                    .setInterpolator(new DecelerateInterpolator()).withEndAction(afterEntrance).start();
                return true;
            }
        });
    }

    private void render(boolean animate, Runnable afterEntrance) {
        if(snapshot.has("token")){showDashboard();return;}
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(color(BACKGROUND));
        scroll.setClipToPadding(false);
        body = column();
        body.setPadding(dp(20), dp(18), dp(20), dp(24));
        scroll.addView(body, new ScrollView.LayoutParams(-1, -2));
        setContentView(scroll);
        scroll.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        scroll.requestApplyInsets();

        LinearLayout header = row();
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.arena_mark);
        mark.setPadding(dp(9), dp(9), dp(9), dp(9));
        mark.setBackground(shape(R.color.arena_sidebar, 8, LINE));
        header.addView(mark, new LinearLayout.LayoutParams(dp(43), dp(43)));
        LinearLayout brand = column();
        add(brand, label("Esports Arena", 21, TEXT, true), 0);
        add(brand, label("Human vs AI", 12, MUTED, false), 0);
        weighted(header, brand, 12);
        add(body, header, 0);

        renderPairing();
        enter(body, animate, afterEntrance);
    }

    private void renderPairing() {
        LinearLayout hero = card();
        add(hero, label("Привяжите ноутбук", 26, TEXT, true), 4);
        add(hero, label("Матчи, прогнозы и виджет на телефоне", 15, MUTED, false), 8);
        add(body, hero, 20);

        LinearLayout form = card();
        add(form, label("Частная сеть", 15, TEXT, true), 0);
        LinearLayout options = row();
        add(form, options, 8);
        Button netbirdButton = button("NetBird", netbird ? SELECTED : BACKGROUND, netbird ? INK : TEXT, view -> chooseNetwork(true, options));
        Button tailscaleButton = button("Tailscale", netbird ? BACKGROUND : SELECTED, netbird ? TEXT : INK, view -> chooseNetwork(false, options));
        netbirdButton.setSelected(netbird);
        tailscaleButton.setSelected(!netbird);
        weighted(options, netbirdButton, 0);
        weighted(options, tailscaleButton, 8);
        add(form, label("HTTPS-адрес ноутбука", 13, MUTED, true), 16);
        address = input("HTTPS-адрес ноутбука", "", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        add(form, address, 6);
        add(form, label("Код привязки", 13, MUTED, true), 11);
        code = input("Код привязки", "Из настроек Esports Arena", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        add(form, code, 6);
        fingerprintLabel = label("Отпечаток сертификата", 13, MUTED, true);
        add(form, fingerprintLabel, 11);
        fingerprint = input("Отпечаток сертификата", "Из настроек Esports Arena", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        add(form, fingerprint, 6);
        updateNetworkForm();
        syncStatus(form, "");
        primary = button("Привязать ноутбук", PRIMARY, INK, view -> refresh(address.getText().toString(),
            code.getText().toString(), netbird ? fingerprint.getText().toString() : ""));
        add(form, primary, 13);
        add(body, form, 12);
    }

    private void chooseNetwork(boolean selected, LinearLayout options) {
        if (syncing || selected == netbird) return;
        netbird = selected;
        Button first = (Button) options.getChildAt(0);
        Button second = (Button) options.getChildAt(1);
        styleChoice(first, netbird);
        styleChoice(second, !netbird);
        updateNetworkForm();
        reveal(address, 0, 4);
        if (netbird) reveal(fingerprint, 25, 4);
    }

    private void styleChoice(Button button, boolean selected) {
        button.setSelected(selected);
        button.setTextColor(color(selected ? INK : TEXT));
        button.setBackground(buttonBackground(selected ? SELECTED : BACKGROUND));
    }

    private void updateNetworkForm() {
        address.setHint(netbird ? "https://100.64.0.10:8964" : "https://ноутбук.сеть.ts.net");
        fingerprintLabel.setVisibility(netbird ? View.VISIBLE : View.GONE);
        fingerprint.setVisibility(netbird ? View.VISIBLE : View.GONE);
    }

    private void syncStatus(LinearLayout parent, String message) {
        LinearLayout info = row();
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleSmall);
        progress.setIndeterminateTintList(ColorStateList.valueOf(color(TEXT)));
        progress.setVisibility(View.GONE);
        info.addView(progress, new LinearLayout.LayoutParams(dp(18), dp(18)));
        status = label(message, 13, MUTED, false);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        weighted(info, status, 5);
        add(parent, info, message.isEmpty() ? 4 : 9);
        if (message.isEmpty()) status.setVisibility(View.GONE);
    }

    private static final String DASHBOARD_URL = "https://arena.invalid/";
    private android.webkit.WebView dashboard;
    private String message = "";
    private boolean dashboardReady;
    private boolean recovery;

    private void stopDashboard() {
        android.webkit.WebView previous = dashboard;
        dashboard = null;
        dashboardReady = false;
        if (previous != null) {
            if (previous.getParent() instanceof android.view.ViewGroup) {
                ((android.view.ViewGroup) previous.getParent()).removeView(previous);
            }
            previous.destroy();
        }
    }

    private void showDashboard() {
        recovery = false;
        stopDashboard();
        final android.webkit.WebView web;
        try {
            web = new android.webkit.WebView(this);
        } catch (RuntimeException error) {
            showRecovery("Android System WebView недоступен.");
            return;
        }
        dashboard = web;
        android.widget.FrameLayout frame = new android.widget.FrameLayout(this);
        frame.setBackgroundColor(color(BACKGROUND));
        frame.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        frame.addView(web, new android.widget.FrameLayout.LayoutParams(-1,-1));
        TextView loading = label("Открываем Esports Arena…", 16, TEXT, true);
        loading.setGravity(Gravity.CENTER);
        loading.setBackgroundColor(color(BACKGROUND));
        frame.addView(loading, new android.widget.FrameLayout.LayoutParams(-1,-1));
        web.setBackgroundColor(color(BACKGROUND));
        android.webkit.WebSettings config = web.getSettings();
        config.setAllowFileAccess(false);
        config.setAllowContentAccess(false);
        config.setCacheMode(android.webkit.WebSettings.LOAD_NO_CACHE);
        config.setJavaScriptEnabled(true);
        web.addJavascriptInterface(new Object() {
            @android.webkit.JavascriptInterface public void dispatch(String command) {
                runOnUiThread(() -> {
                    if (dashboard != web || !DASHBOARD_URL.equals(web.getUrl()) || command == null) return;
                    if ("recovery".equals(command)) {
                        showRecovery("Ошибка интерфейса.");
                        return;
                    }
                    if ("ready".equals(command)) {
                        if (dashboardReady) return;
                        dashboardReady = true;
                        frame.removeView(loading);
                        SyncJob.schedule(ArenaActivity.this);
                        refresh(null, null, null);
                        return;
                    }
                    if (dashboardReady) handleDashboardCommand(command);
                });
            }
        }, "ArenaHost");
        web.setWebViewClient(new android.webkit.WebViewClient() {
            @Override public android.webkit.WebResourceResponse shouldInterceptRequest(android.webkit.WebView view, android.webkit.WebResourceRequest request) {
                String url = request.getUrl().toString();
                try {
                    if (url.equals(DASHBOARD_URL) && request.isForMainFrame())
                        return new android.webkit.WebResourceResponse("text/html", "utf-8", getAssets().open("index.html"));
                    if (url.equals(DASHBOARD_URL + "phone.js"))
                        return new android.webkit.WebResourceResponse("application/javascript", "utf-8", getAssets().open("phone.js"));
                    if (url.equals(DASHBOARD_URL + "phone.css"))
                        return new android.webkit.WebResourceResponse("text/css", "utf-8", getAssets().open("phone.css"));
                } catch (java.io.IOException error) {
                    android.util.Log.w("ArenaDashboard", "Missing dashboard asset", error);
                }
                return new android.webkit.WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                    java.util.Collections.emptyMap(), new java.io.ByteArrayInputStream(new byte[0]));
            }
            @Override public boolean shouldOverrideUrlLoading(android.webkit.WebView view, android.webkit.WebResourceRequest request) {
                return true;
            }
            @Override public void onPageFinished(android.webkit.WebView view, String url) {
                if (dashboard == web && DASHBOARD_URL.equals(url)) push();
            }
            @Override public boolean onRenderProcessGone(android.webkit.WebView view, android.webkit.RenderProcessGoneDetail detail) {
                if (dashboard == web) showRecovery("Android System WebView завершил работу.");
                return true;
            }
        });
        setContentView(frame);
        frame.requestApplyInsets();
        web.loadUrl(DASHBOARD_URL);
        frame.postDelayed(() -> {
            if (dashboard == web && !dashboardReady && !isDestroyed())
                showRecovery("Android System WebView не загрузил интерфейс.");
        }, 8000);
    }

    private void handleDashboardCommand(String command) {
        if ("refresh".equals(command)) refresh(null, null, null);
        else if ("disconnect".equals(command)) confirmDisconnect();
        else if (command.matches("page/[0-3]")) currentPage=command.charAt(5)-'0';
        else if (command.startsWith("finance/") && command.length()<20000) changeFinance(command.substring(8));
        else if (command.matches("widget/[0-9]{1,10}/[0-8]/[0-2]/[0-2]")) {
            String[] parts = command.split("/");
            try {
                int id = Integer.parseInt(parts[1]);
                boolean ok = ScoreWidget.save(this,id,Integer.parseInt(parts[2]),Integer.parseInt(parts[3]),Integer.parseInt(parts[4]));
                message = ok ? (id==0?"Подтвердите добавление на рабочий стол":"Настройки сохранены")
                    : "Добавьте виджет через меню рабочего стола и выберите его здесь";
            } catch (RuntimeException error) {
                message = "Рабочий стол не поддерживает добавление из приложения";
            }
            push();
        }
    }

    private void showRecovery(String detail) {
        stopDashboard();
        recovery = true;
        message = detail;
        renderRecovery();
        SyncJob.schedule(this);
    }

    private void renderRecovery() {
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(color(BACKGROUND));
        LinearLayout content = column();
        content.setPadding(dp(18), dp(28), dp(18), dp(24));
        add(content, label("Esports Arena", 26, TEXT, true), 0);
        add(content, label("Сохранённые данные", 17, TEXT, true), 12);
        syncStatus(content, message);
        primary = button("Синхронизировать", PRIMARY, INK, view -> refresh(null,null,null));
        primary.setEnabled(!syncing);
        add(content, primary, 10);
        add(content, button("Открыть основной экран", CONTROL, TEXT, view -> showDashboard()), 8);
        JSONObject profile = snapshot.optJSONObject("profile");
        JSONArray rows = profile == null ? null : profile.optJSONArray("matches");
        List<JSONObject> latest = new ArrayList<>();
        if (rows != null) for (int i=0; i<rows.length(); i++) {
            JSONObject match = rows.optJSONObject(i);
            if (match != null && "finished".equals(match.optString("status"))) latest.add(match);
        }
        latest.sort((a,b) -> b.optString("starts").compareTo(a.optString("starts")));
        if (latest.isEmpty()) add(content,label("Сохранённых результатов пока нет",14,MUTED,false),18);
        for (JSONObject match : latest.subList(0, Math.min(20, latest.size()))) {
            JSONArray teams = match.optJSONArray("teams");
            JSONArray score = match.optJSONArray("score");
            if (teams == null || teams.optJSONObject(0) == null || teams.optJSONObject(1) == null || score == null) continue;
            LinearLayout panel = card();
            add(panel,label(match.optString("game")+" · "+match.optString("tournament"),13,MUTED,false),0);
            add(panel,label(teams.optJSONObject(0).optString("name")+" "+score.optInt(0)+" : "+score.optInt(1)+" "+teams.optJSONObject(1).optString("name"),16,TEXT,true),5);
            add(content,panel,10);
        }
        scroll.addView(content);
        setContentView(scroll);
    }

    private void changeFinance(String payload) {
        if(syncing)return;
        syncing=true;
        message="";
        push();
        new Thread(()->{
            JSONObject result=null;
            String status;
            try{
                result=SyncStore.changeFinance(getApplicationContext(),payload);
                status="Запись сохранена";
            }catch(Exception error){
                status=error instanceof IllegalStateException?error.getMessage():
                    "Не удалось подтвердить сохранение. Проверьте журнал после обновления.";
            }
            JSONObject saved=result;
            String feedback=status;
            runOnUiThread(()->{
                if(isDestroyed())return;
                syncing=false;
                if(saved!=null)snapshot=saved;
                message=feedback;
                push();
            });
        },"arena-finance").start();
    }

    private void push(){
        if(dashboard==null)return;
        try{
            JSONObject data=new JSONObject();
            for(String key:new String[]{"timezone","hideOdds","compareHuman","syncedAt","financeWrite"})data.put(key,snapshot.opt(key));
            JSONObject profile=snapshot.getJSONObject("profile");
            data.put("profile",new JSONObject(profile,new String[]{"matches","accounts","operations","predictions","refreshed","cards"}));
            data.put("page",currentPage);
            data.put("message",message).put("busy",syncing).put("widgets",ScoreWidget.options(this));
            dashboard.evaluateJavascript("window.showArena && window.showArena(JSON.parse("+JSONObject.quote(data.toString())+"))",null);
        }catch(Exception e){android.widget.Toast.makeText(this,"Ошибка отображения",0).show();}
    }
    @Override public void onResume(){
        super.onResume();
        if(dashboard!=null){
            try{
                JSONObject saved=SyncStore.read(this);
                if(saved.optLong("syncedAt")>snapshot.optLong("syncedAt"))snapshot=saved;
            }catch(Exception ignored){}
            message="";
            push();
        }
    }
    @Override public void onDestroy(){
        stopDashboard();
        super.onDestroy();
    }
    private void confirmDisconnect() {
        if (syncing) return;
        new AlertDialog.Builder(this).setMessage("Удалить привязку и локальную копию на телефоне?")
            .setNegativeButton("Отмена", null).setPositiveButton("Отвязать", (dialog, which) -> {
                SyncJob.cancel(this);
                SyncStore.disconnect(this);
                ScoreWidget.prefs(this).edit().clear().apply();
                stopDashboard();
                snapshot = new JSONObject();
                ScoreWidget.updateAll(this, snapshot);
                render(true, null);
            }).show();
    }

    private void refresh(String endpoint, String token, String pin) {
        if (syncing) return;
        syncing = true;
        if(dashboard!=null){message="";push();}else{
        primary.setEnabled(false);
        status.setVisibility(View.VISIBLE);
        status.setTextColor(color(MUTED));
        status.setText("Обновляем данные…");
        progress.setVisibility(View.VISIBLE); }
        new Thread(() -> {
            try {
                JSONObject result = SyncStore.refresh(getApplicationContext(), endpoint, token, pin);
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    syncing = false;
                    snapshot=result;
                    message="";
                    if(endpoint!=null)render(false,null);
                    else if(recovery){message="Данные обновлены";renderRecovery();}
                    else push();
                });
            } catch (Exception error) {
                runOnUiThread(() -> {
                    if (isDestroyed()) return;
                    syncing = false;
                    if(dashboard!=null){message=error instanceof IllegalStateException?error.getMessage():"Не удалось обновить. Показана сохранённая копия. Проверьте сеть и ноутбук.";push();return;}
                    primary.setEnabled(true);
                    progress.setVisibility(View.GONE);
                    status.setTextColor(color(ERROR));
                    if (error instanceof IllegalArgumentException || error instanceof IllegalStateException) status.setText(error.getMessage());
                    else if (error instanceof SSLHandshakeException) status.setText("Не удалось проверить сертификат ноутбука. Сверьте адрес и отпечаток.");
                    else status.setText("Нет соединения. Проверьте частную сеть и Esports Arena на ноутбуке.");
                    reveal(status, 0, 4);
                });
            }
        }, "arena-sync").start();
    }
}



