package local.esportsarena.phone;

import android.app.PendingIntent;
import android.appwidget.*;
import android.content.*;
import android.os.Bundle;
import android.widget.RemoteViews;
import java.util.*;
import org.json.*;

public class ScoreWidget extends AppWidgetProvider {
    static final Class<?>[] providers={Small.class,ScoreWidget.class,Large.class};
    public static final class Small extends ScoreWidget {}
    public static final class Large extends ScoreWidget {}
    static String[] games={"Все","CS2","Dota 2"};
    static String[] types={"Итоги","Скоро","LIVE","Точность","RUB","USD","EUR","GBP","JPY"};
    static SharedPreferences prefs(Context c){ return c.getSharedPreferences("widget-options",0); }
    static JSONArray options(Context c){
        JSONArray out=new JSONArray();
        for(int s=0;s<providers.length;s++){
            for(int id:AppWidgetManager.getInstance(c).getAppWidgetIds(new ComponentName(c,providers[s]))){
                int v=prefs(c).getInt("w"+id,0);
                out.put(new JSONArray().put(id).put(v/3).put(v%3).put(s));
            }
        }
        return out;
    }
    static boolean save(Context c,int id,int kind,int game,int size){
        AppWidgetManager manager=AppWidgetManager.getInstance(c);
        if(size<0||size>2||kind<0||kind>=types.length||game<0||game>2) return false;
        ComponentName provider=new ComponentName(c,providers[size]);
        if(id!=0){
            for(int actual:manager.getAppWidgetIds(provider)) if(id==actual){
                prefs(c).edit().putInt("w"+id,kind*3+game).apply();
                reload(c);return true;
            }
            return false;
        }
        Intent result=new Intent(c,ScoreWidget.class).setAction("local.esportsarena.PIN")
            .putExtra("kind",kind).putExtra("game",game).putExtra("size",size);
        int flags=PendingIntent.FLAG_ONE_SHOT | (android.os.Build.VERSION.SDK_INT>=31?PendingIntent.FLAG_MUTABLE:0);
        return manager.isRequestPinAppWidgetSupported() && manager.requestPinAppWidget(provider,null,
            PendingIntent.getBroadcast(c,(int)android.os.SystemClock.elapsedRealtime(),result,flags));
    }
    @Override public void onReceive(Context c,Intent intent){
        if("local.esportsarena.PIN".equals(intent.getAction())){
            int id=intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,0);
            if(id>0)save(c,id,intent.getIntExtra("kind",0),intent.getIntExtra("game",0),intent.getIntExtra("size",1));
        }else super.onReceive(c,intent);
    }
    @Override public void onDeleted(Context c,int[] ids){
        for(int id:ids)prefs(c).edit().remove("w"+id).apply();
    }
    static String format(String iso,String format){
        return java.time.Instant.parse(iso).atZone(java.time.ZoneId.systemDefault()).format(java.time.format.DateTimeFormatter.ofPattern(format));
    }
    private static String cash(long value,String currency){
        java.text.NumberFormat f=java.text.NumberFormat.getNumberInstance(new Locale("ru","RU"));
        f.setMaximumFractionDigits(2);
        return f.format(java.math.BigDecimal.valueOf(value,"JPY".equals(currency)?0:2))+" "+("RUB".equals(currency)?"₽":currency);
    }
    static String finances(JSONObject p,String currency,int game,int limit)throws JSONException{
        Set<String> accounts=new HashSet<>();
        long balance=0,net=0,pending=0;
        JSONArray list=p.getJSONArray("accounts");
        for(int i=0;i<list.length();i++){
            JSONObject a=list.getJSONObject(i);
            if(!currency.equals(a.getString("currency")))continue;
            accounts.add(a.getString("id"));
            balance+=a.getLong("opening");
        }
        if(accounts.isEmpty())return "Нет счетов в "+currency;
        JSONArray rows=p.getJSONArray("operations");
        for(int i=0;i<rows.length();i++){
            JSONObject op=rows.getJSONObject(i);
            if(op.optBoolean("removed")||!accounts.contains(op.getString("accountId")))continue;
            long amount=op.getLong("amount");
            switch(op.getString("kind")){
                case "deposit":balance+=amount;break;
                case "withdrawal":case "expense":balance-=amount;break;
                case "bet":
                    if("cancelled".equals(op.getString("status")))break;
                    long delta=op.getLong("payout")-amount;
                    balance+=delta;
                    if(game!=0&&!games[game].equals(op.optString("game")))break;
                    if("pending".equals(op.getString("status")))pending+=amount;
                    else net+=delta;
                    break;
            }
        }
        return cash(balance,currency)+(limit>1?"\nСтавки · "+(net>0?"+":"")+cash(net,currency):"")
            +(limit>2?"\nОжидают · "+cash(pending,currency):"");
    }
    static String content(JSONObject p,int kind,int game,int limit,boolean compare)throws Exception{
        if(p==null)return "Откройте Esports Arena";
        if(kind>=4)return finances(p,types[kind],game,limit);
        JSONArray matches=p.getJSONArray("matches");
        List<JSONObject> items=new ArrayList<>();
        int count=0,human=0,ai=0;
        for(int i=0;i<matches.length();i++){
            JSONObject m=matches.getJSONObject(i);
            if(game>0&&!games[game].equals(m.optString("game")))continue;
            if(!new String[]{"finished","upcoming","live","finished"}[kind].equals(m.optString("status")))continue;
            if(kind==1){
                try{if(java.time.Instant.parse(m.optString("starts")).isBefore(java.time.Instant.now().minusSeconds(900)))continue;}
                catch(java.time.format.DateTimeParseException invalid){continue;}
            }
            if(kind==3){
                JSONObject pick=m.optJSONObject("chatPicks");
                String a,b;
                if(pick!=null){a=pick.getString("human");b=pick.getString("ai");}
                else{
                    JSONObject pred=p.getJSONObject("predictions").optJSONObject(m.getString("id"));
                    if(pred==null||(compare&&!pred.has("human")))continue;
                    a=compare?pred.getJSONObject("human").getString("team"):"";
                    b=pred.getJSONObject("snapshot").getJSONArray("teams").getJSONObject("left".equals(pred.getJSONObject("analysis").getString("pick"))?0:1).getString("id");
                }
                JSONArray teams=m.getJSONArray("teams");
                List<String> ids=Arrays.asList(teams.getJSONObject(0).getString("id"),teams.getJSONObject(1).getString("id"));
                String win=m.optString("winner");
                if(!ids.contains(win)||(compare&&!ids.contains(a))||!ids.contains(b))continue;
                count++;if(a.equals(win))human++;if(b.equals(win))ai++;
            }else if(m.optString("source").startsWith("PandaScore")&&!m.has("resultEntry"))items.add(m);
        }
        if(kind==3&&!compare)return ai+" верных прогнозов ИИ";
        if(kind==3)return count==0?"Нет сравнений":"Ты "+Math.round(human*100f/count)+"% · ИИ "+Math.round(ai*100f/count)+"%"+(limit>1?"\nМатчей · "+count:"");
        items.sort((a,b)->(kind==1?1:-1)*a.optString("starts").compareTo(b.optString("starts")));
        List<String> lines=new ArrayList<>();
        for(JSONObject m:items){
            JSONArray t=m.getJSONArray("teams"),v=m.getJSONArray("score");
            String prefix=kind==1?format(m.getString("starts"),limit==1?"HH:mm":"dd.MM HH:mm"):v.getInt(0)+":"+v.getInt(1);
            lines.add(prefix+"  "+t.getJSONObject(0).getString("name")+" — "+t.getJSONObject(1).getString("name"));
            if(lines.size()==limit)break;
        }
        return lines.isEmpty()?"Нет матчей":String.join("\n",lines);
    }
    static void updateAll(Context c,JSONObject snapshot){
        AppWidgetManager manager=AppWidgetManager.getInstance(c);
        JSONArray opts=options(c);
        for(int i=0;i<opts.length();i++)try{
            JSONArray o=opts.getJSONArray(i);
            int id=o.getInt(0),kind=o.getInt(1),game=o.getInt(2),size=o.getInt(3);
            int height=manager.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT,0);
            int limit=height>0?(height<100?1:height<176?2:4):new int[]{1,2,4}[size];
            RemoteViews view=new RemoteViews(c.getPackageName(),R.layout.score_widget);
            String at=snapshot.has("syncedAt")?" · "+format(java.time.Instant.ofEpochMilli(snapshot.optLong("syncedAt")).toString(),"HH:mm"):"";
            view.setTextViewText(R.id.heading,types[kind]+" · "+games[game]+at);
            view.setTextViewText(R.id.score,content(snapshot.optJSONObject("profile"),kind,game,limit,snapshot.optBoolean("compareHuman",true)));
            view.setInt(R.id.score,"setMaxLines",limit*2);
            view.setTextViewTextSize(R.id.score,android.util.TypedValue.COMPLEX_UNIT_SP,kind>=4&&limit==1?19:limit==1?13:15);
            view.setOnClickPendingIntent(R.id.widget_root,PendingIntent.getActivity(c,id,new Intent(c,ArenaActivity.class).setAction("local.esportsarena.OPEN."+kind).putExtra("page",kind>=4?2:kind==3?1:0),PendingIntent.FLAG_IMMUTABLE));
            manager.updateAppWidget(id,view);
        }catch(Exception ignored){}
    }
    static void reload(Context c){
        try{updateAll(c,SyncStore.read(c));}catch(Exception e){updateAll(c,new JSONObject());}
    }
    @Override public void onUpdate(Context c,AppWidgetManager m,int[] ids){reload(c);}
    @Override public void onAppWidgetOptionsChanged(Context c,AppWidgetManager m,int id,Bundle options){reload(c);}
}
