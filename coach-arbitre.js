/*
 * coach-arbitre.js — Coach global de Tatanka Training (lot 3), version 1.0.0
 *
 * ROLE : regarder TOUT l'entrainement (muscles, volume, frequence, recuperation) et proposer AU PLUS UNE modification du programme.
 * Le moteur (coach-engine.js) mesure ; l'arbitre decide quoi dire. Fonctions pures : aucune ecriture, aucune modification des
 * donnees recues, rien n'est jamais applique sans « Accepter ».
 *
 * REGLES FIXES
 *  - Volume de la semaine constant : le total de series du programme ne change jamais. Une serie ajoutee vient toujours d'ailleurs.
 *  - Duree constante : aucune seance rallongee de plus de 60 s, total de la semaine jamais augmente (reference fixe, sans derive).
 *  - Une seule proposition a la fois ; rien pendant l'essai d'un changement accepte (2 seances ; 28 jours pour le volume d'un muscle).
 *  - Donnee manquante = dite telle quelle, jamais devinee. Une lecture elargie (42 ou 56 jours) ne justifie jamais un changement.
 *  - « Ne change rien » est une vraie reponse.
 */
(function (racine, fabrique) {
  if (typeof module === "object" && module.exports) module.exports = fabrique(); else racine.TatankaArbitre = fabrique();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var VERSION = "1.0.0";
  var REGLES = Object.freeze({
    SEANCES_EFFORT: 3,          // l'effort se lit sur les 3 dernieres seances de l'exercice
    REPS_RIR_PEU_FIABLE: 20,    // fourchettes qui commencent a 20 reps et plus : RIR trop difficile a estimer
    ESSAI_SEANCES: 2,           // apres un accord : aucune autre modification du programme avant 2 seances de l'exercice
    REFUS_SEANCES: 3,           // apres un refus : le muscle est laisse tranquille pendant 3 seances de l'exercice
    CALME_VOLUME_JOURS: 28,     // apres un changement de volume ou de repartition : les muscles touches restent au calme 28 jours
    BILAN_EXERCICE: 3,          // efficacite d'un changement d'exercice / de fourchette : 3 comparaisons fiables faites depuis
    BILAN_MUSCLE: 4,            // efficacite d'un changement de volume : 4 comparaisons fiables du muscle ET 28 jours
    ECHECS_VOLUME: 1, ECHECS_EXERCICE: 2, // echecs au-dela desquels une solution n'est plus proposee sur le meme muscle
    BILAN_ABANDON_JOURS: 84,    // au-dela, sans assez de donnees : « non mesurable »
    MARGE_FREQUENCE: 0.5,       // ecart de frequence pris en compte a partir d'une demi-seance par semaine
    MARGE_HABITUEL: 2,          // volume direct sous le niveau habituel des periodes de progression
    MARGE_VOLUME: 1,            // ecart de volume pris en compte seulement a partir d'une serie par semaine
    TOLERANCE_SEANCE_S: 60,
    FENETRES_ELARGIES: [42, 56],
    SERIES_MIN: 2, SERIES_MAX: 5
  });
  var FIABLES = ["progression", "stable", "regression"], VOLUME = ["transferer_serie", "echanger_exercices"];
  var TYPES_PROGRAMME = ["series", "fourchette", "remplacer_exercice", "deplacer_exercice", "echanger_exercices", "transferer_serie"];

  function copie(x) { return JSON.parse(JSON.stringify(x)); }
  function entier(v, d) { var n = parseInt(v, 10); return isNaN(n) ? d : n; }
  function jour(iso) { return iso ? String(iso).slice(0, 10) : null; }
  function plage(CE, f) { return typeof f === "string" ? CE.lireFourchette(f) : f; }
  function pluriel(n, mot) { return n + " " + mot + (n > 1 ? "s" : ""); }

  // ── Programme : total de series, et empreinte (tout ce qui compte pour le volume et la duree, sauf les charges) ──
  function exercicesTravail(CE, routines) {
    var out = []; (Array.isArray(routines) ? routines : []).forEach(function (r) { ((r && r.exercises) || []).forEach(function (e) { if (e && e.name && !CE.estActivation(e)) out.push(e); }); }); return out;
  }
  function totalSeries(CE, routines) { return exercicesTravail(CE, routines).reduce(function (a, e) { return a + entier(e.sets, 3); }, 0); }
  function empreinteProgramme(routines) {
    var s = JSON.stringify((Array.isArray(routines) ? routines : []).filter(Boolean).map(function (r) { return [String(r.id), (r.exercises || []).filter(Boolean).map(function (e) { return [e.name, entier(e.sets, 3), e.repsTarget || "", entier(e.rest, 90), entier(e.warmupSets, 0)]; })]; })), h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return s.length + ":" + h.toString(16);
  }
  function mesureProgramme(CE, routines) {
    var d = CE.dureeProgramme(routines), s = {}; d.seances.forEach(function (x) { s[String(x.routineId)] = x.secondes; });
    return { series: totalSeries(CE, routines), total: d.totalSecondes, seances: s };
  }
  // Reference fixe : celle posee avant le premier changement du coach, tant que le programme est reste tel que le coach l'a laisse.
  // Si l'utilisateur a change son programme lui-meme, c'est SON programme qui devient la reference.
  function referenceProgramme(CE, routines, decisions) {
    var e = empreinteProgramme(routines), der = null;
    Object.keys(decisions).forEach(function (k) { var d = decisions[k]; if (d.global && d.statut === "acceptee" && d.reference && d.empreinteApres === e && (!der || String(d.le) > String(der.le))) der = d; });
    return der ? der.reference : mesureProgramme(CE, routines);
  }
  function respecte(CE, ref, apres) {
    var m = mesureProgramme(CE, apres); if (m.series !== ref.series || m.total > ref.total) return false;
    return Object.keys(m.seances).every(function (k) { return ref.seances[k] !== undefined && m.seances[k] - ref.seances[k] <= REGLES.TOLERANCE_SEANCE_S; });
  }

  // ── Lecture d'un exercice : comparaisons fiables, les plus recentes d'abord. depuis : ne garde que les paires faites APRES ce jour ──
  function comparaisons(CE, hist, fourchette, nom, depuis, max) {
    var h = CE.historiqueMemePlage(hist, fourchette).filter(function (x) { return CE.mesuresSeance(x.series).seriesValides > 0; }), out = [];
    if (depuis) h = h.filter(function (x) { return x.date && x.date > depuis; });
    for (var i = h.length - 1; i > 0 && out.length < (max || 12); i--) {
      if (h[i].date && h[i - 1].date && CE.joursEntre(h[i - 1].date, h[i].date) > CE.REGLES.INTERRUPTION_ALERTE_JOURS) break;
      var p = CE.analyseExercice(h.slice(0, i + 1), { fourchette: plage(CE, fourchette), exercice: nom }).performance;
      if (p === "seance_incomplete") continue;
      if (FIABLES.indexOf(p) < 0) { if (depuis) continue; break; }
      out.push({ date: h[i].date, precedente: h[i - 1].date, resultat: p, memeCharge: CE.mesuresSeance(h[i].series).chargeMax === CE.mesuresSeance(h[i - 1].series).chargeMax });
    }
    return out;
  }
  // Effort des 3 dernieres seances : "conforme" | "facile" | "difficile" | "monte" (memes resultats, de moins en moins de marge) | "non_mesure"
  function effortRecent(CE, hist, fourchette) {
    var f = plage(CE, fourchette); if (f.type !== "reps") return "non_mesure";
    var h = CE.historiqueMemePlage(hist, f).slice(-REGLES.SEANCES_EFFORT), L = h.map(function (x) { return CE.lectureSeanceV4(x, f); });
    if (L.length < REGLES.SEANCES_EFFORT || L.some(function (x) { return !x.mesurable; }) || f.min >= REGLES.REPS_RIR_PEU_FIABLE) return "non_mesure";
    var rirs = []; L.forEach(function (x) { x.series.forEach(function (s) { if (s.rir !== null) rirs.push(s.rir); }); });
    if (rirs.length >= 6 && rirs.every(function (r) { return r === rirs[0]; })) return "non_mesure"; // toujours identique : douteux
    var moy = L.map(function (x) { var v = x.series.filter(function (s) { return s.rir !== null; }); return v.reduce(function (a, s) { return a + s.rir; }, 0) / v.length; });
    var reps = L.map(function (x) { return x.charge + "|" + x.series.reduce(function (a, s) { return a + s.reps; }, 0); });
    if (reps[0] === reps[1] && reps[1] === reps[2] && moy[0] > moy[1] && moy[1] > moy[2] && moy[0] - moy[2] >= 1) return "monte";
    var n = function (k) { return L.filter(function (x) { return x.effort === k; }).length; };
    return n("difficile") >= 2 ? "difficile" : n("facile") >= 2 ? "facile" : "conforme";
  }

  // ── Decisions du coach global : etat et efficacite mesuree ──
  // stopper : le but etait d'arreter une baisse ; ne plus baisser suffit alors.
  function verdictBilan(cs, stopper) {
    var P = cs.filter(function (c) { return c.resultat === "progression"; }).length, B = cs.filter(function (c) { return c.resultat === "regression"; }).length;
    return { progressions: P, baisses: B, total: cs.length, statut: B >= 2 && B >= P ? "defavorable" : P / cs.length >= 0.5 || (stopper && B === 0) ? "efficace" : P / cs.length < 0.34 ? "sans_effet" : "mitige" };
  }
  function bilanDecision(CE, ctx, d) {
    var dep = jour(d.le), age = CE.joursEntre(dep, ctx.aujourdhui), estVolume = VOLUME.indexOf(d.type) >= 0, o = { statut: "en_cours", avant: d.mesureAvant || null, apres: null, raison: null };
    var besoin = estVolume ? REGLES.BILAN_MUSCLE : REGLES.BILAN_EXERCICE;
    var duMuscle = function (m) { var out = []; ctx.groupes.forEach(function (g) { if (ctx.principal(g.nom) === m) out = out.concat(comparaisons(CE, ctx.hist(g.nom), g.fourchette, g.nom, dep, 6)); }); return out; };
    var cs;
    if (estVolume) cs = duMuscle(d.muscle);
    else { var nom = d.type === "remplacer_exercice" ? d.apres.exercice : d.exercice; cs = comparaisons(CE, ctx.hist(nom), d.type === "fourchette" ? d.apres.fourchette : d.fourchette, nom, dep, 6); }
    o.mesures = cs.length; o.besoin = besoin; o.jours = age;
    if (cs.length < besoin || (estVolume && age < REGLES.CALME_VOLUME_JOURS)) { if (age > REGLES.BILAN_ABANDON_JOURS) o.statut = "non_mesurable"; return o; }
    var v = verdictBilan(cs, d.objectif === "stopper_baisse"); o.apres = { progressions: v.progressions, baisses: v.baisses, total: v.total }; o.statut = v.statut;
    if (estVolume && d.muscleDonneur) { // le changement ne doit pas faire baisser l'autre muscle touche
      var cd = duMuscle(d.muscleDonneur); if (cd.length >= besoin && verdictBilan(cd).statut === "defavorable") { o.statut = "defavorable"; o.raison = "autre_muscle"; }
    }
    return o;
  }
  var TEXTES_BILAN = { efficace: "efficace", sans_effet: "sans effet", defavorable: "défavorable", mitige: "effet partiel", non_mesurable: "pas assez de séances pour juger" };
  function texteBilan(b) {
    if (b.statut === "en_cours") return "suivi en cours : " + pluriel(b.mesures, "comparaison") + " sur " + b.besoin + (b.besoin === REGLES.BILAN_MUSCLE && b.jours < REGLES.CALME_VOLUME_JOURS ? ", bilan après 4 semaines" : "");
    if (!b.apres) return TEXTES_BILAN[b.statut];
    return TEXTES_BILAN[b.statut] + " : " + pluriel(b.apres.progressions, "progression") + " sur " + b.apres.total + (b.avant && b.avant.total ? " (avant : " + b.avant.progressions + " sur " + b.avant.total + ")" : "") + (b.raison === "autre_muscle" ? ", mais l'autre muscle touché baisse" : "");
  }

  // ── Diagnostic de chaque muscle ──
  var VERDICTS = { progresse: "progresse", ralentit: "progresse lentement", stagne: "stagne", regresse: "régresse", a_surveiller: "à surveiller", illisible: "pas assez de données", indirect: "travaillé seulement en indirect", non_travaille: "pas travaillé" };
  function diagnosticMuscles(CE, ctx, base) {
    var out = [], elargies = {};
    var elargie = function (j) { return elargies[j] = elargies[j] || CE.performanceMuscles(ctx.seances, { fin: ctx.aujourdhui, jours: j, normaliserNom: ctx.options.normaliserNom, classements: ctx.options.classements }); };
    CE.GROUPES.forEach(function (m) {
      var M = base.muscles[m], exos = base.exercices.filter(function (e) { return e.muscle === m; });
      var stag = exos.filter(function (e) { return e.etat === "stagnation"; }), reg = exos.filter(function (e) { return e.etat === "regression"; }), prog = exos.filter(function (e) { return e.etat === "progression"; });
      var o = { muscle: m, libelle: CE.libelleGroupe(m), direct: M.directParSemaine, indirect: M.indirectParSemaine, frequence: M.frequence, confiance: M.confiance || null, fenetre: 28, reference: M.volume.reference,
        evolutionVolume: ctx.volume.muscles[m].evolution.statut, compte: M.compte ? { progressions: M.compte.progression, stables: M.compte.stable, baisses: M.compte.regression, total: M.compte.fiables } : null };
      if (M.etat === "progression") o.verdict = "progresse";
      else if (M.etat === "stagnation") o.verdict = stag.length && !prog.length ? "stagne" : "ralentit";
      else if (M.etat === "regression") o.verdict = reg.length ? "regresse" : "a_surveiller";
      else if (M.etat === "irregulier") o.verdict = "a_surveiller";
      else if (M.etat === "non_travaille") o.verdict = "non_travaille";
      else if (M.etat === "secondaire_seulement") o.verdict = "indirect";
      else {
        o.verdict = "illisible";
        for (var i = 0; i < REGLES.FENETRES_ELARGIES.length && M.seriesDirectes > 0; i++) { var p = elargie(REGLES.FENETRES_ELARGIES[i]).muscles[m]; if (p.statut !== "ok") continue;
          o.fenetre = REGLES.FENETRES_ELARGIES[i]; o.elargi = true; o.verdict = p.tendance === "hausse" ? "progresse" : p.tendance === "stable" ? "ralentit" : "a_surveiller";
          o.compte = { progressions: p.compte.progression, stables: p.compte.stable, baisses: p.compte.regression, total: p.compte.fiables }; break; }
      }
      // Exercices bloques (5 semaines sans vraie progression) : la moitie ou plus des exercices lisibles du muscle = il stagne ; sinon, il ne peut pas « progresser » pleinement.
      var lus = exos.filter(function (e) { return ["progression", "progression_rapide", "stable", "stagnation", "regression", "baisse_a_confirmer", "plafond"].indexOf(e.etat) >= 0; }), bloques = lus.filter(function (e) { return e.blocage; });
      if (bloques.length && ["progresse", "ralentit", "a_surveiller", "illisible"].indexOf(o.verdict) >= 0) { if (bloques.length * 2 >= lus.length) o.verdict = "stagne"; else if (o.verdict === "progresse") o.verdict = "ralentit"; }
      // Baisse lente d'une partie seulement du muscle : jamais « progresse ». Fatigue declaree : des resultats plats sont attendus, ce n'est pas une stagnation.
      if (o.verdict === "progresse" && exos.some(function (e) { return e.baisseLente; })) o.verdict = "a_surveiller";
      if (o.verdict === "stagne" && base.fatigue && base.fatigue.utilisable && base.fatigue.elevee) o.verdict = "a_surveiller";
      // Stimulation : toujours par rapport a TA reference (periodes ou ce muscle progressait), jamais a une moyenne generale.
      var RV = M.volume.reference, enPlus = RV ? M.directParSemaine + M.indirectParSemaine - RV.totalMax : 0, enMoins = RV ? RV.directMin - M.directParSemaine : 0;
      o.volumeEnHausse = M.volume.etat === "excessif" && !(enPlus >= REGLES.MARGE_VOLUME) && M.volume.raison === "volume_en_hausse_recente";
      o.stimulation = M.volume.etat === "excessif" && (enPlus >= REGLES.MARGE_VOLUME || o.volumeEnHausse) ? "surcharge" : M.volume.etat === "insuffisant" && enMoins >= REGLES.MARGE_VOLUME ? "sous_stimule" : o.verdict === "progresse" ? "adaptee" : "indeterminee";
      o.texteVerdict = VERDICTS[o.verdict]; out.push(o);
    });
    var enHausse = out.filter(function (o) { return o.verdict === "progresse"; }).length;
    out.forEach(function (o) { o.retard = (o.verdict === "stagne" || o.verdict === "regresse") && enHausse >= 2; });
    return out;
  }

  // ── Coherence d'un echange ou d'un remplacement ──
  var FAMILLES = { "Pectoraux": "push", "Deltoïde ant.": "push", "Deltoïde lat.": "push", "Triceps": "push", "Dos": "pull", "Deltoïde post.": "pull", "Biceps": "pull", "Trapèzes": "pull",
    "Quadriceps": "legs", "Ischio-jambiers": "legs", "Fessiers": "legs", "Adducteurs": "legs", "Mollets": "legs" }; // abdominaux et lombaires : partout
  // Push / Pull / Legs : une seance dominee (60 % des series) par une famille n'accepte que cette famille ; une seance mixte (haut du corps,
  // corps entier) accepte les familles qu'elle travaille deja.
  function accepteFamille(CE, ctx, routine, muscle) {
    var f = FAMILLES[muscle], n = {}, total = 0; if (!f) return true;
    exercicesTravail(CE, [routine]).forEach(function (e) { var x = FAMILLES[ctx.principal(ctx.fnNom(e.name))]; if (x) { n[x] = (n[x] || 0) + entier(e.sets, 3); total += entier(e.sets, 3); } });
    var dom = Object.keys(n).filter(function (x) { return n[x] / total >= 0.6; })[0]; return dom ? dom === f : !!n[f];
  }
  // Jours ou un muscle est travaille en direct deux jours de suite, avec CE programme : d'apres les jours ecrits dans les seances du programme et
  // d'apres le calendrier reel des 28 derniers jours. null = calendrier inconnu.
  var SEMAINE = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
  function joursDeSuite(CE, ctx, routines, muscle) {
    var avec = {}, connu = {}; routines.forEach(function (r) { if (r) avec[String(r.id)] = exercicesTravail(CE, [r]).some(function (e) { return ctx.principal(ctx.fnNom(e.name)) === muscle; }); });
    var j = [], n = 0; routines.forEach(function (r) { var k = r ? SEMAINE.indexOf(String(r.day || "").trim().toLowerCase()) : -1; if (k >= 0) connu[String(r.id)] = true; if (k >= 0 && avec[String(r.id)]) j[k] = true; });
    for (var k = 0; k < 7; k++) if (j[k] && j[(k + 1) % 7]) n++;
    var dates = {}; ctx.brutes.forEach(function (s) { var d = s && s.date ? String(s.date).slice(0, 10) : null, id = s ? String(s.routineId) : ""; if (!d || !(id in avec)) return; var a = CE.joursEntre(d, ctx.aujourdhui); if (a < 0 || a >= 28) return; connu[id] = true; if (avec[id]) dates[d] = true; });
    var l = Object.keys(dates).sort(); for (var i = 1; i < l.length; i++) if (CE.joursEntre(l[i - 1], l[i]) === 1) n++;
    return Object.keys(avec).every(function (id) { return !avec[id] || connu[id]; }) ? n : null;
  }
  // Meme type de mouvement et meme travail : meme muscle principal, meme categorie (polyarticulaire ou isolation), memes muscles secondaires.
  function memeMouvement(CE, a, b, options) {
    var x = CE.classerExercice(a, options), y = CE.classerExercice(b, options), l = function (z) { return z.secondaires.slice().sort().join("|"); };
    return !!x.principal && !!x.mouvement && x.principal === y.principal && x.mouvement === y.mouvement && l(x) === l(y);
  }

  // ═══ ARBITRE ═══
  // donnees : { sessions, routines, fatigue, decisions } ; options : { maintenant, normaliserNom, classements, base }
  // base : resultat de CE.propositionsAdaptation(..., { v4: true }) (recalcule s'il manque).
  // Retour : { version, statut, message, detail, muscles, proposition | null, suivi, chargesEnPause }
  //   statut : "programme_ok" | "proposition" | "essai" | "surveiller" | "effort" | "fatigue" | "donnees_insuffisantes"
  function arbitrer(CE, donnees, options) {
    donnees = donnees || {}; options = options || {};
    var aujourdhui = options.maintenant !== undefined ? CE.dateLocale(options.maintenant) : CE.dateLocale(new Date());
    var fnNom = typeof options.normaliserNom === "function" ? options.normaliserNom : function (n) { return String(n || "").trim(); };
    var brutes = Array.isArray(donnees.sessions) ? donnees.sessions : [], routines = Array.isArray(donnees.routines) ? donnees.routines : [], decisions = CE.lireDecisions(donnees.decisions).decisions;
    var base = options.base || CE.propositionsAdaptation(donnees, { v4: true, maintenant: aujourdhui, normaliserNom: options.normaliserNom, classements: options.classements });
    var seances = CE.normaliserSeances(brutes, options), hists = {}, princ = {}, optsM = { fin: aujourdhui, normaliserNom: options.normaliserNom, classements: options.classements };
    var ctx = { brutes: brutes, fnNom: fnNom, aujourdhui: aujourdhui, seances: seances, options: options, groupes: CE.exercicesDuProgramme(routines, fnNom), volume: CE.volumeMuscles(seances, optsM),
      hist: function (n) { return hists[n] = hists[n] || CE.historiqueExercice(seances, n); }, principal: function (n) { return n in princ ? princ[n] : princ[n] = CE.classerExercice(n, options).principal; } };
    var muscles = diagnosticMuscles(CE, ctx, base), parM = {}; muscles.forEach(function (m) { parM[m.muscle] = m; });
    var bilan14 = CE.bilanEntrainement(seances, optsM), generale = bilan14.constats.filter(function (c) { return c.type === "baisse_generale"; })[0] || null;
    var fat = base.fatigue, fatigueDeclaree = !!(fat && fat.utilisable && fat.elevee);
    var apresS = function (nom, iso, pl) { return CE.seancesApres(brutes, nom, fnNom, iso, pl); };

    // Suivi des decisions deja prises
    var suivi = Object.keys(decisions).filter(function (k) { return decisions[k].global; }).map(function (k) { var d = decisions[k];
      var o = { id: k, titre: d.titre, type: d.type, le: d.le, statut: d.annulee ? "annulee" : d.statut, decision: d };
      if (d.statut === "acceptee") { o.bilan = bilanDecision(CE, ctx, d); o.texte = texteBilan(o.bilan); o.conseilAnnuler = o.bilan.statut === "sans_effet" || o.bilan.statut === "defavorable"; }
      return o; }).sort(function (a, b) { return String(b.le).localeCompare(String(a.le)) || (a.id < b.id ? -1 : 1); });
    var echoue = function (type, exercice) { return suivi.some(function (s) { return s.type === type && s.decision.exercice === exercice && (s.statut === "annulee" || s.conseilAnnuler); }); };
    // Solutions deja essayees sur ce MUSCLE et sans bon resultat : bilan « sans effet » ou « defavorable », ou annulee apres le delai du bilan.
    // Deplacer une serie ou repartir : un echec suffit. Fourchette ou remplacement (autres exercices du muscle) : deux echecs.
    var echecs = function (types, m) { return suivi.filter(function (s) { var d = s.decision; if (types.indexOf(s.type) < 0 || d.muscle !== m) return false;
      return s.conseilAnnuler || (s.statut === "annulee" && !!d.annuleeLe && CE.joursEntre(jour(d.le), jour(d.annuleeLe)) >= REGLES.CALME_VOLUME_JOURS); }); };
    var epuise = function (type, m) { return echecs([type], m).length >= (VOLUME.indexOf(type) >= 0 ? REGLES.ECHECS_VOLUME : REGLES.ECHECS_EXERCICE); };
    var res = { version: VERSION, aujourdhui: aujourdhui, statut: null, message: "", detail: "", muscles: muscles, proposition: null, suivi: suivi, fatigueGenerale: !!generale, fatigueDeclaree: fatigueDeclaree, chargesEnPause: !!generale || fatigueDeclaree };
    var fin = function (statut, message, detail) { res.statut = statut; res.message = message; res.detail = detail || ""; return res; };

    var lisibles = muscles.filter(function (m) { return m.compte; }), enHausse = muscles.filter(function (m) { return m.verdict === "progresse"; });
    if (ctx.volume.statut !== "ok" || !lisibles.length) return fin("donnees_insuffisantes", "Pas encore assez de séances récentes pour juger ton programme.", "Continue à noter tes charges, tes répétitions et ton RIR.");

    // 1. Fatigue generale : passe avant tout. Le volume ne change pas (regle fixe) : c'est l'effort qui baisse, pas le programme.
    if (generale) {
      var rg = {}; generale.raisons.forEach(function (r) { rg[r.code] = r; });
      return fin("fatigue", "Fatigue générale : lève le pied cette semaine, sans changer ton programme.", rg.baisses.valeur + " baisses sur " + rg.baisses.sur + " comparaisons en 14 jours, sur " + rg.muscles.valeur + " muscles. Garde tes charges et arrête chaque série avec 1 à 2 répétitions de plus en réserve. Les hausses de charge sont en pause.");
    }

    // 2. Essai en cours : on attend.
    var enCours = suivi.filter(function (s) { if (s.statut !== "acceptee") return false; var d = s.decision; return apresS(d.type === "remplacer_exercice" ? d.apres.exercice : d.exercice, d.le, CE.plageDecision(d, ctx.groupes)) < REGLES.ESSAI_SEANCES; })[0];
    if (enCours) { var ne = apresS(enCours.type === "remplacer_exercice" ? enCours.decision.apres.exercice : enCours.decision.exercice, enCours.le, CE.plageDecision(enCours.decision, ctx.groupes));
      return fin("essai", "Changement en cours d'essai : " + enCours.titre + ".", "Séance " + ne + " sur " + REGLES.ESSAI_SEANCES + " faite. Aucun autre changement de programme d'ici là."); }

    // Muscles laisses tranquilles : refus recent, ou changement de volume de moins de 28 jours.
    var calme = {};
    suivi.forEach(function (s) { var d = s.decision;
      if (s.statut === "acceptee" && VOLUME.indexOf(d.type) >= 0 && CE.joursEntre(jour(d.le), aujourdhui) < REGLES.CALME_VOLUME_JOURS) { calme[d.muscle] = "changement"; if (d.muscleDonneur) calme[d.muscleDonneur] = "changement"; }
      if (s.statut !== "acceptee" && apresS(d.exercice, d.annuleeLe || d.le) < REGLES.REFUS_SEANCES) calme[d.muscle] = "refus"; });
    // Exercices deja pris en charge par le coach de charge (V4) ou en essai.
    var prisV4 = {}; base.propositions.forEach(function (p) { if (p.type === "charge" || p.type === "fourchette_temporaire") prisV4[p.cible.exercice] = p; });
    var essaiV4 = {}, diagV4 = {}; base.exercices.forEach(function (e) { if (e.enEssai) essaiV4[e.exercice] = true; }); ((base.v4 && base.v4.exercices) || []).forEach(function (d) { diagV4[d.exercice + "|" + d.fourchette] = d; });
    var libre = function (nom) { return !essaiV4[nom] && !prisV4[nom]; };

    var ref = referenceProgramme(CE, routines, decisions), T = CE.texteFourchette, chiffre = CE.chiffre;
    var occ = function (o) { return { routineId: o.routineId, routineNom: o.routineNom, index: o.index, nom: o.nom }; };
    var groupesDe = function (m) { return ctx.groupes.filter(function (g) { return ctx.principal(g.nom) === m; }); };
    // Une proposition n'est retenue que si, appliquee a une copie, le total de series est identique et la duree respectee.
    var valider = function (p) {
      var a = CE.appliquerProposition(routines, p, { normaliserNom: fnNom }); if (!a.ok || !respecte(CE, ref, a.routines)) return null;
      p.id = "global|" + [p.type, p.cible.exercice, p.cible.fourchette, JSON.stringify(p.avant), JSON.stringify(p.apres)].join("|");
      p.global = true; p.statut = "proposee"; p.confiance = p.confiance || "moyenne"; p.reference = ref; p.empreinteApres = empreinteProgramme(a.routines); p.changements = changementsDe(p);
      p.duree = { ok: true, texte: "Même nombre de séries dans la semaine, durée inchangée." }; return p;
    };
    var mesureAvant = function (g) { var c = comparaisons(CE, ctx.hist(g.nom), g.fourchette, g.nom, null, 3), v = c.length ? verdictBilan(c) : null; return v ? { progressions: v.progressions, baisses: v.baisses, total: v.total } : null; };
    var cibleDe = function (g, os) { return { exercice: g.nom, fourchette: T(g.fourchette), occurrences: (os || g.occurrences).map(occ) }; };

    // ── Remedes, du plus petit au plus grand ──
    var nouvelleFourchette = function (g, m, raison) {
      if (echoue("fourchette", g.nom) || epuise("fourchette", m) || g.fourchette.type !== "reps" || !(g.fourchette.max > g.fourchette.min)) return null;
      // Un pas raisonnable : environ un tiers de repetitions en moins pour les series longues (30-50 -> 20-35), 2 en moins sinon.
      var f = g.fourchette, a5 = function (x) { return Math.round(x * 0.7 / 5) * 5; }, vues = {}, c = [f.max <= 20 ? CE.nouvelleFourchette(f, CE.modeMesure(f)) : null, f.min >= 15 ? { min: a5(f.min), max: a5(f.max) } : { min: f.min - 2, max: f.max - 2 }];
      for (var i = 0; i < c.length; i++) { if (!c[i] || c[i].min < 5 || c[i].max <= c[i].min) continue; var t = c[i].min + "-" + c[i].max; if (vues[t]) continue; vues[t] = true;
        var p = valider({ type: "fourchette", muscle: m, cible: cibleDe(g), avant: { fourchette: T(f) }, apres: { fourchette: t }, titre: g.nom + " : passer en " + t + " répétitions", mesureAvant: mesureAvant(g),
          raison: raison + " Je te propose une autre fourchette : même exercice, mêmes séries." + (c[i].max < f.max ? " Prends une charge un peu plus lourde." : " Prends une charge un peu plus légère.") }); if (p) return p; }
      return null;
    };
    var remplacer = function (g, m, raison) {
      if (echoue("remplacer_exercice", g.nom) || epuise("remplacer_exercice", m)) return null;
      var au = {}; ctx.groupes.forEach(function (x) { au[x.nom] = true; });
      var act = CE.productivite(ctx.hist(g.nom)), noms = {}; seances.forEach(function (s) { s.exercices.forEach(function (x) { if (!au[x.nom] && ctx.principal(x.nom) === m && memeMouvement(CE, g.nom, x.nom, options)) noms[x.nom] = true; }); });
      var c = Object.keys(noms).map(function (n) { return { nom: n, p: CE.productivite(ctx.hist(n)) }; }).filter(function (x) { return x.p.fiables >= REGLES.BILAN_EXERCICE && x.p.part > (act.part || 0) && !echoue("remplacer_exercice", x.nom); })
        .sort(function (a, b) { return b.p.part - a.p.part || b.p.fiables - a.p.fiables || (a.nom < b.nom ? -1 : 1); });
      for (var i = 0; i < c.length; i++) { var p = valider({ type: "remplacer_exercice", muscle: m, cible: cibleDe(g), avant: { exercice: g.nom }, apres: { exercice: c[i].nom }, titre: "Remplacer " + g.nom + " par " + c[i].nom, mesureAvant: mesureAvant(g),
        raison: raison + " " + c[i].nom + ", que tu as déjà fait, progressait dans " + chiffre(c[i].p.part) + " % de tes séances comparables (" + c[i].p.progressions + " sur " + c[i].p.fiables + "), contre " + chiffre(act.part || 0) + " % pour " + g.nom + ". Mêmes séries, même fourchette." }); if (p) return p; }
      return null;
    };
    // Une serie passe d'un exercice a un autre DANS LA MEME SEANCE : volume total et duree constants.
    var transferer = function (vers, depuis, m, raison, texteDonneur) {
      if (epuise("transferer_serie", m)) return null;
      var c = [];
      vers.forEach(function (gv) { if (!libre(gv.nom) || echoue("transferer_serie", gv.nom)) return; gv.occurrences.forEach(function (ov) { if (ov.series >= REGLES.SERIES_MAX) return;
        depuis.forEach(function (gd) { if (!libre(gd.nom) || gd.nom === gv.nom) return; gd.occurrences.forEach(function (od) { if (String(od.routineId) === String(ov.routineId) && od.series > REGLES.SERIES_MIN) c.push({ gv: gv, ov: ov, gd: gd, od: od }); }); }); }); });
      c.sort(function (a, b) { return a.ov.series - b.ov.series || b.od.series - a.od.series || (a.gv.nom + a.gd.nom < b.gv.nom + b.gd.nom ? -1 : 1); });
      for (var i = 0; i < c.length; i++) { var x = c[i], md = ctx.principal(x.gd.nom);
        var p = valider({ type: "transferer_serie", muscle: m, muscleDonneur: md === m ? ctx.principal(x.gv.nom) : md, cible: cibleDe(x.gv, [x.ov]), avant: { series: x.ov.series },
          apres: { series: x.ov.series + 1, depuis: { exercice: x.gd.nom, fourchette: T(x.gd.fourchette), routineId: x.od.routineId, index: x.od.index, series: x.od.series - 1 } }, mesureAvant: mesureAvant(md === m ? x.gd : x.gv),
          titre: "« " + x.ov.routineNom + " » : " + x.gv.nom + " " + (x.ov.series + 1) + " séries, " + x.gd.nom + " " + (x.od.series - 1) + " séries", raison: raison + " " + texteDonneur(x) }); if (p) return p; }
      return null;
    };
    // Un echange respecte la logique des seances (Push / Pull / Legs) et ne fait jamais travailler un des deux muscles deux jours de suite.
    var coherent = function (p, x) {
      var rt = function (id) { return routines.filter(function (r) { return r && String(r.id) === String(id); })[0]; }, apres = CE.appliquerProposition(routines, p, { normaliserNom: fnNom }).routines;
      if (!accepteFamille(CE, ctx, rt(x.oy.routineId), p.muscle) || !accepteFamille(CE, ctx, rt(x.o.routineId), x.my)) return false;
      return [p.muscle, x.my].every(function (m) { var a = joursDeSuite(CE, ctx, routines, m), b = joursDeSuite(CE, ctx, apres, m); return b !== null && (b === 0 || (a !== null && b <= a && m !== p.muscle)); });
    };
    // Cause probable d'un muscle qui n'avance plus, comparee a SES periodes de progression : frequence, puis volume. null = aucune cause connue.
    var causeDe = function (m) {
      var M = parM[m], R = M.reference; if (!R) return null;
      if (echecs(VOLUME, m).length) return null; // deja traitee, sans resultat : ce n'etait pas la bonne cause
      if (R.frequenceHabituelle - M.frequence >= REGLES.MARGE_FREQUENCE) return "frequence";
      if (M.evolutionVolume === "hausse" && M.direct + M.indirect - R.totalMax >= REGLES.MARGE_VOLUME) return "volume_haut";
      return R.directMin - M.direct >= REGLES.MARGE_VOLUME || R.directHabituel - M.direct >= REGLES.MARGE_HABITUEL ? "volume_bas" : null;
    };
    var texteCause = function (m, c) {
      var M = parM[m], R = M.reference;
      return c === "frequence" ? M.libelle + " : travaillé " + chiffre(M.frequence) + " fois par semaine, contre " + chiffre(R.frequenceHabituelle) + " d'habitude quand il progressait. Retrouve d'abord ce rythme"
        : c === "volume_haut" ? M.libelle + " n'avance plus alors que son volume a augmenté (" + chiffre(M.direct + M.indirect) + " séries par semaine, " + chiffre(R.totalMax) + " au plus quand il progressait) : c'est la première piste, avant tout autre changement"
        : M.libelle + " : " + chiffre(M.direct) + " séries directes par semaine, contre " + chiffre(R.directHabituel) + " d'habitude quand il progressait. C'est la première piste, avant tout autre changement";
    };
    // Tout le muscle dans une seule seance : un de ses exercices change de seance avec un exercice d'un muscle qui progresse.
    var repartir = function (m, raison) {
      if (epuise("echanger_exercices", m)) return null;
      var M = parM[m], gs = groupesDe(m), rs = {}; gs.forEach(function (g) { g.occurrences.forEach(function (o) { rs[String(o.routineId)] = true; }); });
      if (Object.keys(rs).length !== 1 || gs.length < 2 || !M.reference || !(M.reference.frequenceHabituelle - M.frequence >= REGLES.MARGE_FREQUENCE)) return null;
      var c = []; gs.slice().reverse().forEach(function (g) { if (!libre(g.nom) || echoue("echanger_exercices", g.nom)) return; var o = g.occurrences[0];
        ctx.groupes.forEach(function (y) { var my = ctx.principal(y.nom); if (!my || my === m || !parM[my] || parM[my].verdict !== "progresse" || calme[my] || !libre(y.nom)) return;
          y.occurrences.forEach(function (oy) { if (!rs[String(oy.routineId)] && oy.series === o.series) c.push({ g: g, o: o, y: y, oy: oy, my: my }); }); }); });
      for (var i = 0; i < c.length; i++) { var x = c[i], p = valider({ type: "echanger_exercices", muscle: m, muscleDonneur: x.my, cible: cibleDe(x.g, [x.o]), avant: { routineId: x.o.routineId, routineNom: x.o.routineNom }, mesureAvant: mesureAvant(x.g),
        apres: { routineId: x.oy.routineId, routineNom: x.oy.routineNom, echange: { exercice: x.y.nom, fourchette: T(x.y.fourchette), routineId: x.oy.routineId, index: x.oy.index } },
        titre: "Échanger " + x.g.nom + " (« " + x.o.routineNom + " ») et " + x.y.nom + " (« " + x.oy.routineNom + " »)",
        raison: raison + " Tout son travail est dans une seule séance (" + chiffre(M.frequence) + " fois par semaine, " + chiffre(M.reference.frequenceHabituelle) + " d'habitude quand il progressait). L'échange le répartit sur deux séances." }); if (p && coherent(p, x)) return p; }
      return null;
    };
    var refTexte = function (R) { return pluriel(R.periodes, "période") + " de 4 semaines où il progressait"; };
    var retenir = function (p, m) { res.proposition = p; return fin("proposition", p.titre, p.raison); };
    var surveille = [], effort = []; surveille.push = function (x) { return surveille.indexOf(x) < 0 ? Array.prototype.push.call(surveille, x) : surveille.length; }; // jamais deux fois la meme phrase

    // 3. Regressions confirmees (3 seances), la plus marquee d'abord.
    var regs = muscles.filter(function (m) { return m.verdict === "regresse"; }).sort(function (a, b) { return (b.compte ? b.compte.baisses : 0) - (a.compte ? a.compte.baisses : 0) || (a.muscle < b.muscle ? -1 : 1); });
    for (var r = 0; r < regs.length; r++) {
      var R = regs[r], gsR = groupesDe(R.muscle), exR = base.exercices.filter(function (e) { return e.muscle === R.muscle && e.etat === "regression"; }).map(function (e) { return e.exercice; }).sort();
      if (calme[R.muscle]) { surveille.push(R.libelle + " en baisse, " + (calme[R.muscle] === "refus" ? "tu as préféré ne rien changer pour l'instant" : "changement récent à laisser agir")); continue; }
      var lentes = base.exercices.filter(function (e) { return e.muscle === R.muscle && e.baisseLente; }), L0 = lentes[0], p3 = null;
      var constatR = L0 ? R.libelle + " en baisse lente : " + L0.exercice + ", " + chiffre(L0.baisseLente.avant) + " → " + chiffre(L0.baisseLente.apres) + " répétitions par série à " + chiffre(L0.baisseLente.charge) + " kg depuis le " + L0.baisseLente.depuis.slice(8, 10) + "/" + L0.baisseLente.depuis.slice(5, 7) + "."
        : R.libelle + " en baisse : " + R.compte.baisses + " baisses sur " + R.compte.total + " comparaisons en 28 jours.";
      if (fatigueDeclaree) { surveille.push(R.libelle + " en baisse, avec une fatigue élevée déclarée : récupère d'abord"); continue; }
      if (R.stimulation === "surcharge") {
        var enTrop = constatR + " Volume actuel : " + chiffre(R.direct) + " séries directes et " + chiffre(R.indirect) + " indirectes par semaine, " + (R.volumeEnHausse ? "en hausse par rapport aux 4 semaines d'avant." : "au-dessus de tes " + refTexte(R.reference) + " (" + chiffre(R.reference.totalMax) + " au plus).");
        // La serie retiree va a un muscle qui n'est ni en baisse, ni en surcharge, ni deja au-dessus de sa reference ; un muscle sous-stimule passe d'abord.
        var preneurs = ctx.groupes.filter(function (g) { var m = ctx.principal(g.nom), M = m && parM[m]; return M && m !== R.muscle && !calme[m] && ["progresse", "ralentit", "stagne"].indexOf(M.verdict) >= 0 && !M.elargi && M.reference && (M.stimulation === "sous_stimule" || M.direct + 1 <= M.reference.directMax); });
        var prio = preneurs.filter(function (g) { return parM[ctx.principal(g.nom)].stimulation === "sous_stimule"; });
        var donne = gsR.filter(function (g) { return exR.indexOf(g.nom) >= 0; }).concat(gsR.filter(function (g) { return exR.indexOf(g.nom) < 0; }));
        var txt = function (x) { return "Une de ses séries passe à " + parM[ctx.principal(x.gv.nom)].libelle.toLowerCase() + ", qui a de la marge : le total de ta semaine ne change pas."; };
        donne.forEach(function (g) { delete prisV4[g.nom]; }); // la cause est le volume : le coach global parle a la place de la baisse de charge
        p3 = transferer(prio, donne, R.muscle, enTrop, txt) || transferer(preneurs, donne, R.muscle, enTrop, txt);
        base.propositions.forEach(function (p) { if (p.type === "charge") prisV4[p.cible.exercice] = p; });
        if (p3) p3.objectif = "stopper_baisse";
        if (p3) p3.remplaceCharge = donne.map(function (g) { return g.nom; });
      }
      var cR = p3 ? null : causeDe(R.muscle);
      if (cR) { if (cR === "frequence") p3 = repartir(R.muscle, constatR); if (!p3) { surveille.push(texteCause(R.muscle, cR)); continue; } }
      for (var q = 0; !p3 && q < gsR.length; q++) if (exR.indexOf(gsR[q].nom) >= 0 && libre(gsR[q].nom)) p3 = remplacer(gsR[q], R.muscle, constatR);
      if (p3) return retenir(p3);
      surveille.push(echecs(VOLUME, R.muscle).length ? R.libelle + " en baisse : le changement de volume essayé n'a pas aidé, je ne le repropose pas" + (exR.some(function (n) { return prisV4[n]; }) ? ". Ajuste d'abord la charge" : ". Garde tes charges et regarde ta récupération") : exR.some(function (n) { return prisV4[n]; }) ? R.libelle + " en baisse : le coach te propose d'abord d'ajuster la charge" : R.libelle + " en baisse, sans cause assez claire pour changer ton programme");
    }

    // 4. Stagnations reelles, la plus ancienne d'abord.
    var stags = [];
    ctx.groupes.forEach(function (g) {
      var m = ctx.principal(g.nom); if (!m || !libre(g.nom)) return; var e = base.exercices.filter(function (x) { return x.exercice === g.nom && T(x.fourchette) === T(g.fourchette); })[0]; if (!e || e.etat !== "stagnation") return;
      var d = diagV4[g.nom + "|" + T(g.fourchette)]; if (d && (d.phase === "haut_atteint" || d.phase === "reprise")) return; // il manque une charge, pas un changement de programme
      if (g.occurrences.some(function (o) { var rt = routines.filter(function (x) { return x && String(x.id) === String(o.routineId); })[0]; return rt && rt.exercises[o.index].fourchetteOrigine; })) return; // prolongation V4 en cours
      if (!e.blocage) return; // quelques seances identiques ne suffisent pas : lecture sur 5 semaines (moteur, blocageV4)
      stags.push({ g: g, m: m, bloc: e.blocage, depuis: e.blocage.depuis, effort: effortRecent(CE, ctx.hist(g.nom), g.fourchette) });
    });
    stags.sort(function (a, b) { return a.depuis < b.depuis ? -1 : a.depuis > b.depuis ? 1 : a.g.nom < b.g.nom ? -1 : 1; });
    for (var s = 0; s < stags.length; s++) {
      var S = stags[s], M = parM[S.m], tout = M.verdict === "stagne";
      if (calme[S.m]) { surveille.push(S.g.nom + " stable, " + (calme[S.m] === "refus" ? "tu as préféré ne rien changer pour l'instant" : "changement récent à laisser agir")); continue; }
      // Lecture a cheval sur un changement de volume accepte : elle melange l'avant et l'apres (baisse puis reprise = plat en moyenne), on attend.
      if (suivi.some(function (s) { var d = s.decision; return s.statut === "acceptee" && VOLUME.indexOf(d.type) >= 0 && !s.conseilAnnuler && (d.muscle === S.m || d.muscleDonneur === S.m) && jour(d.le) > S.bloc.lecture; })) { surveille.push(S.g.nom + " stable, changement récent à laisser agir"); continue; }
      if (S.effort === "facile") { effort.push(S.g.nom); continue; }
      // Bloque avec un volume au-dessus de la normale : la cause probable est le volume, pas la fourchette. La regle de surcharge (baisse confirmee) decide.
      if (M.stimulation === "surcharge") { surveille.push(S.g.nom + " n'avance plus et le volume de ce muscle a augmenté : j'attends confirmation avant de changer quoi que ce soit"); continue; }
      var bas = base.exercices.filter(function (e) { return e.muscle === S.m && e.exercice !== S.g.nom && e.etat === "regression"; })[0];
      if (bas) { surveille.push(S.g.nom + " n'avance plus et " + bas.exercice + " baisse : le muscle récupère peut-être mal, ce n'est pas une question de fourchette"); continue; }
      if (S.effort === "difficile") { surveille.push(S.g.nom + " n'avance plus et tu forces plus que prévu : vise d'abord le RIR prévu"); continue; }
      if (S.effort === "monte") { surveille.push(S.g.nom + " : mêmes résultats avec de moins en moins de marge, la fatigue monte peut-être"); continue; }
      if (fatigueDeclaree) { surveille.push(S.g.nom + " stable, mais tu as déclaré une fatigue élevée : récupère d'abord"); continue; }
      var constat = S.bloc.seances + " séances à " + chiffre(S.bloc.charge) + " kg en " + T(S.g.fourchette) + " depuis le " + S.depuis.slice(8, 10) + "/" + S.depuis.slice(5, 7) + ", sans vraie progression.", p4 = null;
      var ca = M.verdict === "progresse" ? null : causeDe(S.m); // le reste du muscle avance : la cause est dans l'exercice, pas dans son volume
      if (ca === "frequence" || ca === "volume_bas") {
        if (ca === "frequence") p4 = repartir(S.m, M.libelle + " n'avance plus. " + constat);
        else if (S.effort === "conforme" && M.indirect <= M.direct) {
          var donneurs = ctx.groupes.filter(function (g) { var md = ctx.principal(g.nom), D = md && parM[md]; return D && md !== S.m && !calme[md] && D.verdict === "progresse" && !D.elargi && D.reference && D.direct - 1 >= D.reference.directMin; });
          p4 = transferer([S.g].concat(groupesDe(S.m).filter(function (g) { return g !== S.g; })), donneurs, S.m, M.libelle + " n'avance plus avec " + chiffre(M.direct) + " séries directes par semaine, moins que lors de tes " + refTexte(M.reference) + " (" + chiffre(M.reference.directHabituel) + " d'habitude).",
            function (x) { var D = parM[ctx.principal(x.gd.nom)]; return D.libelle + " progresse et garde de la marge : une de ses séries change de place, le total de ta semaine ne bouge pas."; });
        }
        // Cause connue mais sans solution a volume et duree constants : on la dit, on ne propose pas une autre fourchette a la place.
        if (!p4) { surveille.push(texteCause(S.m, ca) + (ca === "volume_bas" && S.effort === "non_mesure" ? ". Note ton RIR pour que le coach puisse aller plus loin" : "")); continue; }
      } else if (ca === "volume_haut") { surveille.push(texteCause(S.m, ca)); continue; }
      else if (tout) p4 = remplacer(S.g, S.m, constat) || nouvelleFourchette(S.g, S.m, constat);
      else p4 = nouvelleFourchette(S.g, S.m, constat + (M.verdict === "progresse" ? " Le reste du muscle avance." : "")) || remplacer(S.g, S.m, constat);
      if (p4) return retenir(p4);
      surveille.push(S.g.nom + (echecs(TYPES_PROGRAMME, S.m).length ? " n'avance plus : les solutions déjà essayées n'ont pas aidé, je ne les repropose pas" : " stable : aucun changement utile sans toucher au volume ou à la durée"));
    }

    var arretes = muscles.filter(function (m) { return m.verdict === "stagne" || m.verdict === "regresse"; }); // securite : jamais « tout va bien » dans ce cas
    // Fatigue declaree : passe avant « pousse un peu plus » et avant les details, et dit la meme chose que la seance.
    if (fatigueDeclaree) return fin("surveiller", "Ne change rien, récupère d'abord.", "Tu as déclaré une fatigue élevée (" + fat.score + "/" + fat.max + ")" + (arretes.length || surveille.length ? "." : ", mais tes performances tiennent.") + " Garde tes charges, sans chercher de répétition en plus." + (surveille.length ? " À surveiller : " + surveille[0] + "." : ""));
    if (effort.length) return fin("effort", "Pousse un peu plus sur " + effort.slice(0, 2).join(" et ") + ".", "Résultats stables avec plus de marge que prévu : ton programme n'est pas en cause. Vise le RIR prévu sur chaque série." + (surveille.length ? " À surveiller : " + surveille[0] + "." : ""));
    if (surveille.length) return fin("surveiller", "Rien à changer, je surveille.", surveille.slice(0, 2).join(". ") + ".");
    if (arretes.length) return fin("surveiller", "Rien à changer, je surveille.", arretes.map(function (m) { return m.libelle + " " + m.texteVerdict; }).join(", ") + " : le coach suit d'abord la charge de ces exercices.");
    var aVoir = muscles.filter(function (m) { return m.verdict === "a_surveiller"; });
    if (aVoir.length) return fin("surveiller", "Rien à changer, je surveille.", aVoir.slice(0, 3).map(function (m) { return m.libelle; }).join(", ") + " : résultats irréguliers, à confirmer sur les prochaines séances.");
    return fin("programme_ok", "Ton programme fonctionne, continue.", enHausse.length + " muscle" + (enHausse.length > 1 ? "s progressent" : " progresse") + ", aucun en retard.");
  }

  // ── Annulation : retire seulement ce que le coach a change, et seulement si c'est encore sa valeur ──
  function changementsDe(p) {
    if (p.type === "transferer_serie") return [{ champ: "sets", exercice: p.cible.exercice, fourchette: p.cible.fourchette, routineId: p.cible.occurrences[0].routineId, avant: p.avant.series, apres: p.apres.series },
      { champ: "sets", exercice: p.apres.depuis.exercice, fourchette: p.apres.depuis.fourchette, routineId: p.apres.depuis.routineId, avant: p.apres.depuis.series + 1, apres: p.apres.depuis.series }];
    if (p.type === "echanger_exercices") return [{ champ: "seance", exercice: p.cible.exercice, fourchette: p.cible.fourchette, avant: p.avant.routineId, apres: p.apres.routineId }, { champ: "seance", exercice: p.apres.echange.exercice, fourchette: p.apres.echange.fourchette, avant: p.apres.routineId, apres: p.avant.routineId }];
    var champ = p.type === "fourchette" ? "repsTarget" : "name";
    return p.cible.occurrences.map(function (o) { return { champ: champ, exercice: p.type === "fourchette" ? p.cible.exercice : p.apres.exercice, fourchette: p.type === "fourchette" ? p.apres.fourchette : p.cible.fourchette, routineId: o.routineId, avant: champ === "name" ? o.nom : p.avant.fourchette, apres: champ === "name" ? p.apres.exercice : p.apres.fourchette }; });
  }
  // Renvoie { ok, routines, n } (n = nombre de changements retires). ok:false : le programme a ete trop modifie, rien n'est touche.
  function annuler(CE, routines, decision, options) {
    var fnNom = options && typeof options.normaliserNom === "function" ? options.normaliserNom : function (n) { return String(n || "").trim(); };
    var out = copie(Array.isArray(routines) ? routines : []), ch = decision && Array.isArray(decision.changements) ? decision.changements : [], faits = [], T = CE.texteFourchette;
    var lieu = function (nom, fourchette, routineId) { var l = []; out.forEach(function (r) { ((r && r.exercises) || []).forEach(function (e, i) { if (e && !CE.estActivation(e) && fnNom(e.name) === nom && !faits.some(function (x) { return x.e === e; })) l.push({ r: r, e: e, i: i, plage: T(CE.lireFourchette(e.repsTarget || "8-12")) === fourchette, ici: String(r.id) === String(routineId) }); }); });
      l.sort(function (a, b) { return (b.ici ? 2 : 0) + (b.plage ? 1 : 0) - (a.ici ? 2 : 0) - (a.plage ? 1 : 0); }); return l[0] || null; };
    if (!ch.length) return { ok: false, routines: null, n: 0 };
    var paire = decision.type === "transferer_serie" || decision.type === "echanger_exercices";
    ch.forEach(function (c) { var x = lieu(c.exercice, c.fourchette, c.champ === "seance" ? c.apres : c.routineId); if (!x) return;
      if (c.champ === "sets" ? entier(x.e.sets, 3) !== c.apres : c.champ === "seance" ? String(x.r.id) !== String(c.apres) : c.champ === "repsTarget" ? T(CE.lireFourchette(x.e.repsTarget)) !== T(CE.lireFourchette(c.apres)) : fnNom(x.e.name) !== fnNom(c.apres)) return;
      x.c = c; faits.push(x); });
    if (paire && faits.length !== ch.length) return { ok: true, routines: out, n: 0 }; // les deux moities ensemble ou rien : le volume reste constant
    if (decision.type === "echanger_exercices") { var a = faits[0], b = faits[1]; if (a.r === b.r) return { ok: true, routines: out, n: 0 }; a.r.exercises[a.i] = b.e; b.r.exercises[b.i] = a.e; }
    else faits.forEach(function (x) { x.e[x.c.champ] = x.c.avant; });
    return { ok: true, routines: out, n: faits.length };
  }

  return Object.freeze({ VERSION: VERSION, REGLES: REGLES, TYPES_PROGRAMME: TYPES_PROGRAMME, arbitrer: arbitrer, annuler: annuler, totalSeries: totalSeries, mesureProgramme: mesureProgramme, texteBilan: texteBilan });
});
