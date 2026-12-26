/*
 * coach-engine.js — Moteur d'analyse du Coach Tatanka Training (Coach V2), version 0.7.0
 *
 * ROLE : lire les donnees qu'on lui transmet et retourner des analyses. RIEN D'AUTRE.
 *   - aucun acces a localStorage, Supabase, au reseau, au DOM ou a React ;
 *   - ne modifie jamais ce qu'on lui donne (seances, routines, programme, reponses de fatigue) :
 *     il travaille sur des copies normalisees ;
 *   - ne contient AUCUNE fonction « appliquer » : une adaptation future sera une PROPOSITION
 *     (objet de donnees) que l'application montrera a l'utilisateur, qui seul decide.
 *
 * BRANCHEMENT (op. 4), ecran par ecran : Seance en cours, Fin de seance, onglet Progres. Repli V1 si ce fichier ne charge pas.
 *
 * COUCHES
 *   1. normalisation  : dates, tri chronologique, lecture du RIR (et de sa fiabilite), fourchettes de repetitions, series valides
 *   2. mesures        : force estimee, tonnage, repetitions, series par muscle
 *   3. catalogue      : un seul classement exercice -> muscle principal / secondaires / type de mouvement
 *   4. diagnostics    : UNE definition de la progression, diagnostic par exercice, tendance de cycle, conseil de double progression,
 *                       et trois lectures distinctes : performance, volume de travail (series, tonnage), tendance generale
 *   5. domaines       : fatigue, recuperation, volume musculaire, priorites, morphologie (prepares pour les futures adaptations)
 *   6. propositions   : format reserve (liste vide pour l'instant), jamais appliquees par le moteur
 *
 * Comportements V1 conserves (verifies par tests/coach-engine.test.js contre le vrai code V1) :
 *   formule de force (Epley arrondie), double progression (derniere serie d'abord), increment de charge 2,5 / 1,25 kg,
 *   seuils du diagnostic (+7 % et +3 kg = trop rapide ; plafond a 97 % ; regression > 4 % sur 3 seances), series de 100, gainage.
 * Incoherences V1 corrigees ici (et seulement ici, tant que l'appli n'est pas branchee) :
 *   historique trie par date ; une seule formule et un seul seuil de force (12 reps) ; une seule definition de la progression ;
 *   tendance de cycle sur toutes les seances ; un seul catalogue muscles ; un seul score de fatigue ; series prevues lues dans
 *   la routine de l'utilisateur (plus dans le programme code en dur) ; dates locales.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.CoachEngine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var VERSION = "0.21.0";

  // Reglages centralises (une seule valeur par regle).
  var REGLES = Object.freeze({
    FORCE_REPS_MAX: 12,            // au-dela, la force estimee reste calculee (non plafonnee) mais est marquee « non fiable » ;
                                   // c'est aussi la limite entre fourchettes « force » (<= 12) et « repetitions » (> 12)
    FOURCHETTE_DEFAUT: "8-12",     // fourchette utilisee quand l'exercice n'en a pas (comportement V1)
    SERIES_PREVUES_DEFAUT: 3,      // nombre de series prevues si la routine ne le dit pas (comportement V1)
    INCREMENT_LOURD: 2.5,          // charge >= 20 kg (V1)
    INCREMENT_LEGER: 1.25,         // charge < 20 kg (V1)
    SEUIL_CHARGE_LOURDE: 20,
    TROP_RAPIDE_PCT: 0.07,         // V1
    TROP_RAPIDE_KG: 3,             // V1
    PLAFOND_PCT: 0.97,             // V1
    PLAFOND_MARGE_REPS: 1.5,       // V1 : moyenne >= 10,5 pour 8-12 (= haut de fourchette - 1,5)
    REGRESSION_PCT: 0.04,          // V1
    TENDANCE_PCT: 0.01,            // tendance de cycle : +-1 % sur la droite = stable
    VOLUME_PCT: 0.02,              // volume de travail : tonnage a +-2 % = stable (meme seuil que le bilan V1)
    SERIE_SUSPECTE_FACTEUR: 3,     // serie ignoree par l'analyse si ses reps >= 3 x la mediane des autres series du meme exercice (>= 2 autres)
    SERIE_SUSPECTE_ECART: 20,      // ... et au moins 20 reps de plus que cette mediane (evite les faux positifs a 1-5 reps)
    INVERSION_REPS_FACTEUR: 2,     // saisie « probablement inversee » : reps > 2 x le haut de fourchette...
    INVERSION_MARGE: 3,            // ... ET charge qui, lue comme des reps, tombe dans la fourchette (+-3) : ex. 6 x 80 en 8-12 = 80 kg x 6
    RUPTURE_CHARGE_PCT: 0.2,       // comparaison non fiable si la charge change de >= 20 % d'une seance a l'autre...
    RUPTURE_REPS_MARGE: 1.5,       // ... avec des reps moyennes quasi identiques (+-1,5) : changement de machine ou de reglage probable
    DIAGNOSTIC_REPS_MAX: 15,       // perimetre V1 du diagnostic : fourchettes jusqu'a 15 reps
    SYNTHESE_SEANCES: 8,           // onglet Progres : tendance calculee sur les 8 dernieres seances (= liste affichee)
    RIR_DUR_MAX: 4,                // serie « dure » = RIR connu <= 4
    RIR_HAUT: 4,                   // V1 : RIR moyen >= 4 -> « pousse plus fort »
    RIR_BAS: 1,                    // V1 : RIR moyen <= 1 -> « sois prudent »
    JOURS_SANS_MUSCLE: 7,          // V1 : alerte muscle non travaille depuis plus de 7 jours
    FATIGUE_VALEUR_MAX: 3,         // questionnaire fatigue : chaque critere note de 0 a 3
    FATIGUE_SEUILS: [2, 5, 9],     // une seule echelle, sur 15 (5 criteres) : 0-2 bas, 3-5 modere, 6-9 eleve, 10-15 tres eleve
    // Etape 3 (0.10.0) : volume et performances par muscle. Aucun coefficient : direct et indirect sont deux compteurs separes.
    CHARGE_SUSPECTE_MAX: 1,        // R-P2 : charge <= 1 kg...
    CHARGE_SUSPECTE_REFERENCE: 10, // ... alors que l'exercice a deja ete enregistre avec >= 10 kg -> « charge probablement erronee »
    REFERENCE_CONSEIL_JOURS: 28,   // 0.12.0 regle 1 : conseil en seance et pre-remplissage = reference de 28 jours au plus (J-28 inclus)
    INTERRUPTION_ALERTE_JOURS: 28, // 0.12.0 : alertes calculees dans une periode sans interruption de plus de 28 jours entre deux seances
    PAUSE_JOURS: 7,                // pause = ecart >= 7 jours entre deux seances (toutes routines)
    FENETRE_JOURS: 28,             // fenetre principale glissante (J-27 a J)
    FENETRE_COURTE_JOURS: 14,      // detection des baisses (J-13 a J)
    SEMAINES_ACTIVES_MIN: 2,       // en dessous : « donnees insuffisantes »
    VOLUME_EVOLUTION_PCT: 0.2,     // R-V4 : ecart signale si >= 20 %...
    VOLUME_EVOLUTION_SERIES: 2,    // ... ET >= 2 series par semaine
    EFFICACE_RIR_MAX: 3,           // serie efficace = RIR reellement saisi <= 3...
    EFFICACE_PART_SAISIE: 0.5,     // ... calculee seulement si >= 50 % des series du muscle ont un RIR saisi...
    EFFICACE_MIN_SERIES: 8,        // ... et au moins 8 series au RIR saisi
    PERF_MIN_FIABLES: 4,           // R-P6 : >= 4 comparaisons fiables,
    PERF_MIN_SEANCES: 2,           //        >= 2 seances distinctes,
    PERF_MIN_BLOC: 3,              //        >= 1 exercice avec >= 3 seances dans son bloc comparable
    TENDANCE_HAUSSE_PCT: 0.6,      // R-P7 : hausse = P >= 60 % et B <= 10 %
    TENDANCE_HAUSSE_BAISSE_MAX: 0.1,
    TENDANCE_BAISSE_MIN: 2,        // baisse = B >= 2 sur >= 2 seances et B >= P
    CONFIANCE_FIABLES: 8,          // R-P8 : confiance haute = >= 8 fiables, >= 2 exercices, >= 4 seances, >= 3 semaines actives,
    CONFIANCE_EXERCICES: 2,
    CONFIANCE_SEANCES: 4,
    CONFIANCE_SEMAINES: 3,
    CONFIANCE_NON_INTERPRETEES_MAX: 0.3, //  <= 30 % de comparaisons non interpretees
    GENERALE_FIABLES: 10,          // R-D1 : >= 10 comparaisons fiables, >= 30 % de baisses, sur >= 3 muscles et >= 3 seances
    GENERALE_BAISSE_PCT: 0.3,
    GENERALE_MUSCLES: 3,
    GENERALE_SEANCES: 3,
    GENERALE_HAUTE_FIABLES: 20,    // confiance haute si >= 20 comparaisons et aucun retour de pause
    LOCALE_BAISSES: 2,             // R-D2 : >= 2 baisses sur >= 2 seances, B >= P...
    LOCALE_AUTRES_MAX: 0.2,        // ... et les autres muscles < 20 % de baisses
    ISOLEE_BAISSES: 2,             // R-D4 : une seance avec >= 2 baisses, sans baisse ailleurs sur ces exercices
    // 0.18.0 : PROPOSITIONS D'ADAPTATION (jamais appliquees par le moteur ; l'utilisateur accepte ou refuse). Seuils regroupes ici.
    ADAPT_RECENT_JOURS: 28,        // un exercice n'est evalue que si sa derniere seance (meme plage que la routine) date de 28 jours au plus
    ADAPT_STAGNATION_COMPARAISONS: 3, // stagnation = les 3 dernieres comparaisons FIABLES de l'exercice, sans aucune progression ni baisse persistante
    ADAPT_VOLUME_BAS: 10,          // volume DIRECT du muscle < 10 series / semaine active : une serie de plus est proposee en cas de stagnation
    ADAPT_VOLUME_HAUT: 20,         // volume DIRECT du muscle > 20 series / semaine active : une serie de moins est proposee en cas de baisse du muscle
    ADAPT_SERIES_MIN: 2,           // jamais moins de 2 series de travail proposees
    ADAPT_SERIES_MAX: 5,           // jamais plus de 5 series de travail proposees
    ADAPT_BAISSE_CHARGE_PCT: 0.05, // baisse de performance persistante : charge proposee = -5 % (arrondie a l'increment, vers le bas)
    ADAPT_MEME_PLAGE_JOURS: 56,    // stagnation dans la meme plage depuis >= 8 semaines (volume suffisant) : nouvelle plage de repetitions proposee
    ADAPT_FREQUENCE_BASSE: 1.5,    // muscle travaille < 1,5 fois / semaine active, tout dans une seule routine : repartition proposee
    ADAPT_SEANCES_APRES_ACCEPTATION: 2, // apres une proposition acceptee, l'exercice n'est plus evalue avant 2 seances faites avec le nouveau programme
    ADAPT_SEANCES_APRES_BAISSE: 3,      // lot 2 : apres une baisse de charge acceptee, une nouvelle baisse se juge sur 3 seances faites depuis (jamais avec les seances d'avant)
    ADAPT_SEANCES_APRES_REFUS: 3,       // lot 2 (24/12) : une proposition refusee (ou annulee) peut revenir apres 3 nouvelles seances de l'exercice, si elle est toujours justifiee
    ADAPT_FATIGUE_JOURS: 7,        // le questionnaire de fatigue n'est pris en compte que s'il est complet et rempli dans les 7 derniers jours
    // 0.20.0 : reference individuelle et duree. Les anciens seuils universels ADAPT_VOLUME_BAS / ADAPT_VOLUME_HAUT ne sont plus utilises.
    ADAPT_REF_FENETRES: 26,        // periodes de reference : 26 fenetres de 28 jours, terminees tous les 14 jours (un an au plus)
    ADAPT_REF_PAS_JOURS: 14,
    ADAPT_REMPLACANT_MIN_COMPARAISONS: 2, // un remplacant doit avoir au moins 2 comparaisons fiables dans son historique
    ADAPT_TOLERANCE_DUREE_S: 120   // regle A (David, 28/11) : aucune seance > duree estimee actuelle + 2 min, total de la semaine non augmente
  });

  // ─────────────────────────── outils internes (purs) ───────────────────────────
  function num(v) { if (v === null || v === undefined || v === "") return null; var n = typeof v === "number" ? v : parseFloat(String(v).replace(",", ".")); return isFinite(n) ? n : null; }
  function int(v) { var n = num(v); return n === null ? null : Math.trunc(n); }
  function round1(x) { return Math.round(x * 10) / 10; }
  function sansAccents(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); }

  // ═══════════════════════ 1. NORMALISATION ═══════════════════════

  // RIR : 0 est une vraie valeur (serie a l'echec). Absent, vide, illisible ou hors 0-10 = inconnu (null). Meme regle que parseRir d'index.html.
  function lireRir(v) { if (v === null || v === undefined || v === "") return null; var n = parseInt(v, 10); return (isNaN(n) || n < 0 || n > 10) ? null : n; }

  // Fiabilite du RIR d'une serie enregistree :
  //   "saisi"       valeur choisie explicitement (rirSaisi:true)
  //   "prerempli"   valeur non choisie par l'utilisateur (rirSaisi:false avec une valeur)
  //   "non_verifie" series anciennes (pas de champ rirSaisi) : impossible de savoir si la valeur a ete saisie
  //   "inconnu"     pas de RIR
  function statutRir(serie) {
    var r = lireRir(serie && serie.rir);
    if (r === null) return "inconnu";
    if (serie.rirSaisi === true) return "saisi";
    if (serie.rirSaisi === false) return "prerempli";
    return "non_verifie";
  }

  // Fourchette de repetitions. Formats rencontres : "8-12", "10- 15", "20", "100" (serie de 100), "45-60s" (secondes).
  function lireFourchette(txt) {
    var brut = (txt === null || txt === undefined) ? "" : String(txt).trim();
    var defaut = brut === "";
    var t = defaut ? REGLES.FOURCHETTE_DEFAUT : brut.replace(/\s+/g, "");
    if (t === "100") return { type: "serie100", min: 100, max: 100, texte: brut, defaut: false };
    var m = /^(\d+)(?:-(\d+))?(s|sec)?$/i.exec(t);
    if (!m) return { type: "inconnu", min: null, max: null, texte: brut, defaut: false };
    var a = parseInt(m[1], 10), b = m[2] ? parseInt(m[2], 10) : a;
    if (b < a) { var x = a; a = b; b = x; }
    return { type: m[3] ? "duree" : "reps", min: a, max: b, texte: brut, defaut: defaut };
  }

  // Date « AAAA-MM-JJ » d'une seance, ou null. Date du jour en heure LOCALE (pas UTC).
  function dateSeance(s) { var d = s && s.date; return (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d)) ? d.slice(0, 10) : null; }
  function dateLocale(d) { if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d; var x = d instanceof Date ? d : new Date(d); var p = function (n) { return (n < 10 ? "0" : "") + n; }; return x.getFullYear() + "-" + p(x.getMonth() + 1) + "-" + p(x.getDate()); }
  // SEULE lecture de l'horloge du moteur : la date du jour par defaut (analyser, volumeMuscles, performanceMuscles, bilanEntrainement).
  function jourParDefaut() { return dateLocale(new Date()); }
  function joursEntre(a, b) { // a, b : "AAAA-MM-JJ" ; nombre de jours calendaires de a a b
    var pa = a.split("-").map(Number), pb = b.split("-").map(Number);
    return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
  }

  // Tri chronologique unique : date, puis id (les id sont l'horodatage d'enregistrement), puis ordre d'origine.
  // Les seances sans date lisible sont placees a la fin. Retourne un NOUVEAU tableau ; l'ordre stocke n'est pas touche.
  function trierSeances(sessions) {
    return (Array.isArray(sessions) ? sessions : []).map(function (s, i) { return { s: s, i: i, d: dateSeance(s), id: num(s && s.id) }; })
      .sort(function (x, y) {
        if (x.d !== y.d) { if (x.d === null) return 1; if (y.d === null) return -1; return x.d < y.d ? -1 : 1; }
        if (x.id !== null && y.id !== null && x.id !== y.id) return x.id - y.id;
        return x.i - y.i;
      }).map(function (x) { return x.s; });
  }

  // Serie normalisee (copie). Valide = charge > 0 et reps > 0 (regle V1 « weight && reps »).
  function normaliserSerie(st) {
    st = st || {};
    var w = num(st.weight), r = int(st.reps);
    return { charge: w, reps: r, rir: lireRir(st.rir), statutRir: statutRir(st), rirCible: lireRir(st.rirCible), rirReel: lireRir(st.rirReel), valide: !!(w && w > 0 && r && r > 0), fait: st.done !== false, type: st.setType || null };
  }

  function nomParDefaut(n) { return String(n || "").trim(); }

  // EXERCICE D'ACTIVATION (0.13.0) : propriete « activation: true » posee dans la ROUTINE par l'utilisateur, recopiee dans la
  // seance au demarrage et enregistree avec elle. Seule la valeur true compte (absente ou autre = exercice de travail, comme
  // toutes les seances enregistrees avant 0.13.0). Jamais deduite du nom ni du catalogue.
  function estActivation(e) { return !!e && e.activation === true; }

  // Seances normalisees, triees. options.normaliserNom : fonction de correction des noms (ex. normalizeExName de l'appli).
  // Les exercices d'ACTIVATION sont exclus ici, donc de TOUTES les analyses du moteur (historique, progression, records,
  // volume direct et indirect, frequence, recuperation). options.avecActivation : les garder (marques activation: true).
  // Les donnees enregistrees ne sont jamais modifiees : seule la copie analysee est filtree.
  function normaliserSeances(sessions, options) {
    var fnNom = (options && typeof options.normaliserNom === "function") ? options.normaliserNom : nomParDefaut;
    var garder = !!(options && options.avecActivation);
    return trierSeances(sessions).map(function (s) {
      return {
        id: s && s.id !== undefined ? s.id : null, date: dateSeance(s), routineId: s && s.routineId !== undefined ? s.routineId : null,
        routine: (s && s.routineName) || null,
        exercices: ((s && s.exercises) || []).filter(function (e) { return e && (garder || !estActivation(e)); }).map(function (e) {
          if (estActivation(e)) return { nom: fnNom(e.name), fourchette: lireFourchette(e.repsTarget), series: (e.sets || []).map(normaliserSerie), activation: true };
          return { nom: fnNom(e.name), fourchette: lireFourchette(e.repsTarget), series: (e.sets || []).map(normaliserSerie) };
        })
      };
    });
  }

  // PROTECTION ANALYTIQUE (lecture seule) : une serie dont les reps sont aberrantes par rapport aux autres series du meme exercice
  // dans la meme seance (ex. 6,8 kg x 112 entre deux 6,8 kg x 12) est marquee « suspecte » et ignoree par l'analyse
  // (valide: false). Meme traitement pour une saisie PROBABLEMENT INVERSEE (charge et reps permutees, voir REGLES.INVERSION_*).
  // La donnee enregistree n'est JAMAIS modifiee : seule la copie analysee porte la marque.
  // Ne s'applique pas aux series de 100 ni aux exercices en duree.
  // R-P2 (0.10.0) : « charge probablement erronee » (code charge_suspecte) = charge <= 1 kg alors que l'exercice a deja ete enregistre
  // avec au moins 10 kg (contexte.chargeMaxAvant = plus lourde charge analysable des seances PRECEDENTES). Ex. Mollets debout machine « 1 ».
  // Toute comparaison qui touche une seance portant cette marque est non fiable (voir comparabiliteEntre).
  // CHARGES CONVENTIONNELLES (0.11.0) : valeur saisie volontairement comme « unite » propre a un exercice, PAS des kilogrammes.
  //   Mollets debout machine : 1 = travail au poids du corps (valeur constante pour suivre la progression en repetitions).
  //   - une serie a cette valeur n'est jamais « charge probablement erronee » (R-P2 ne s'applique pas a elle) ;
  //   - entre deux seances a charge conventionnelle : progression lue en REPETITIONS a charge constante ;
  //   - jamais comparee directement a une charge en kg (raison « unite_charge ») ; elle n'entre pas dans la charge max en kg.
  //   Regle personnelle de l'utilisateur, a deplacer plus tard dans son profil (etape 8). Les donnees enregistrees ne changent pas :
  //   seule la copie analysee porte la marque « conventionnelle ».
  var CHARGES_CONVENTIONNELLES = Object.freeze({ "mollets debout machine": Object.freeze({ valeur: 1, nature: "poids_du_corps" }) });
  function chargeConventionnelle(nom) { return nom ? CHARGES_CONVENTIONNELLES[sansAccents(String(nom).trim())] || null : null; }
  function marquerConventionnelles(series, nom) {
    var cc = chargeConventionnelle(nom); if (!cc) return series;
    return (series || []).map(function (st) {
      if (!st || !st.valide || st.conventionnelle || st.charge !== cc.valeur) return st;
      var c = {}; Object.keys(st).forEach(function (k) { c[k] = st[k]; }); c.conventionnelle = cc.nature; return c;
    });
  }
  // Unite d'une entree d'historique (series valides) : "kg" | "conventionnelle" | "mixte" | null (aucune serie valide).
  function uniteEntree(h) {
    var v = seriesNorm(h && h.series).filter(function (st) { return st.valide; }); if (!v.length) return null;
    var c = v.filter(function (st) { return st.conventionnelle; }).length;
    return c === 0 ? "kg" : c === v.length ? "conventionnelle" : "mixte";
  }
  function mediane(a) { a = a.slice().sort(function (x, y) { return x - y; }); var m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
  function filtrerSuspectes(series, fourchette, contexte) {
    var f = fourchette || {}, nb = 0, ref = contexte && contexte.chargeMaxAvant;
    series = marquerConventionnelles(series, contexte && contexte.exercice);
    var marquer = function (st, code) { nb++; var c = {}; Object.keys(st).forEach(function (k) { c[k] = st[k]; }); c.valide = false; c.suspecte = code; return c; };
    var chargeSuspecte = function (st) { return st && st.valide && !st.conventionnelle && ref >= REGLES.CHARGE_SUSPECTE_REFERENCE && st.charge <= REGLES.CHARGE_SUSPECTE_MAX; };
    series = (series || []).map(function (st) { return chargeSuspecte(st) ? marquer(st, "charge_suspecte") : st; });
    if (f.type === "serie100" || f.type === "duree") return { series: series.slice(), nb: nb };
    var v = series.filter(function (st) { return st && st.valide; });
    var out = series.map(function (st) {
      if (!st || !st.valide) return st;
      // Saisie probablement inversee (charge <-> reps) : ex. Tractions 6 x 80 en 8-12 (en realite 80 kg x 6).
      if (f.type === "reps" && f.max && st.reps > REGLES.INVERSION_REPS_FACTEUR * f.max && st.charge >= f.min - REGLES.INVERSION_MARGE && st.charge <= f.max + REGLES.INVERSION_MARGE)
        return marquer(st, "inversion_probable");
      var autres = v.filter(function (x) { return x !== st; }).map(function (x) { return x.reps; });
      var md = autres.length >= 2 ? mediane(autres) : 0;
      if (autres.length >= 2 && st.reps >= REGLES.SERIE_SUSPECTE_FACTEUR * md && st.reps - md >= REGLES.SERIE_SUSPECTE_ECART) {
        return marquer(st, "reps_aberrantes");
      }
      return st;
    });
    return { series: out, nb: nb };
  }

  // Historique d'un exercice : UNE entree par seance ou il apparait (seances deja normalisees et triees).
  // Si l'exercice figure deux fois dans la meme seance (ex. un bloc lourd 10-15 et un bloc leger 15-20), seule la PREMIERE
  // occurrence est analysee, comme le V1 : regrouper deux blocs differents fausse les comparaisons (verifie sur donnees reelles).
  // « occurrences » indique combien de fois l'exercice figurait dans la seance.
  function historiqueExercice(seancesNorm, nom) {
    var out = [], chargeMaxAvant = 0;
    seancesNorm.forEach(function (s) {
      var entree = null;
      s.exercices.forEach(function (e) {
        if (e.nom !== nom) return;
        if (!entree) { var fs = filtrerSuspectes(e.series, e.fourchette, { chargeMaxAvant: chargeMaxAvant, exercice: nom }); entree = { date: s.date, id: s.id, fourchette: e.fourchette, series: fs.series, seriesSuspectes: fs.nb, occurrences: 1 }; out.push(entree); }
        else entree.occurrences++;
      });
      if (entree) chargeMaxAvant = Math.max(chargeMaxAvant, chargeMaxValide([entree]));
    });
    return out;
  }
  // Plus lourde charge ANALYSABLE en kg (serie valide, non suspecte, non conventionnelle) d'une liste d'entrees d'historique.
  function chargeMaxValide(entrees) {
    var m = 0; (entrees || []).forEach(function (h) { ((h && h.series) || []).forEach(function (st) { st = st && st.statutRir ? st : normaliserSerie(st); if (st.valide && !st.conventionnelle && st.charge > m) m = st.charge; }); });
    return m;
  }

  // ═══════════════════════ 2. MESURES ═══════════════════════

  // Formule de force V1 (Epley, arrondie) — identique a e1RM() d'index.html, entrees invalides = 0.
  function e1RM(w, r) { var _w = parseFloat(w), _r = parseInt(r, 10); if (!_w || isNaN(_w) || !_r || isNaN(_r) || _r <= 0) return 0; return Math.round(_w * (1 + _r / 30)); }
  // Force estimee d'une serie : formule V1, NON plafonnee. Au-dela de 12 reps elle est peu fiable : la mesure de la seance
  // l'indique (forceFiable:false) et la progression en repetitions est suivie a part.
  function forceSerie(serie) { return serie && serie.valide ? e1RM(serie.charge, serie.reps) : 0; }

  // Mesures d'une seance d'un exercice. Trois axes distincts :
  //   charge  : chargeMax ;  repetitions : repsTotal et repsAChargeMax (reps faites a la charge la plus lourde) ;
  //   force   : force estimee (meilleure serie) + forceFiable (meilleure serie <= 12 reps).
  function mesuresSeance(series) {
    var v = (series || []).filter(function (s) { return s.valide; });
    var rir = { saisi: 0, prerempli: 0, non_verifie: 0, inconnu: 0 };
    v.forEach(function (s) { rir[s.statutRir]++; });
    var chargeMax = v.reduce(function (m, s) { return Math.max(m, s.charge); }, 0), best = null;
    v.forEach(function (s) { var fs = forceSerie(s); if (!best || fs > best.f) best = { f: fs, reps: s.reps }; });
    var repsTotal = v.reduce(function (a, s) { return a + s.reps; }, 0);
    return {
      seriesValides: v.length,
      force: best ? best.f : 0,
      forcePrecise: v.reduce(function (m, s) { return Math.max(m, s.charge * (1 + s.reps / 30)); }, 0),
      forceFiable: !!best && best.reps <= REGLES.FORCE_REPS_MAX,
      tonnage: round1(v.reduce(function (a, s) { return a + s.charge * s.reps; }, 0)),
      repsTotal: repsTotal,
      repsMoy: v.length ? repsTotal / v.length : 0,
      chargeMax: chargeMax,
      repsAChargeMax: v.filter(function (s) { return s.charge === chargeMax; }).reduce(function (a, s) { return a + s.reps; }, 0),
      seriesAChargeMax: v.filter(function (s) { return s.charge === chargeMax; }).length,
      seriesDures: v.filter(function (s) { return s.rir !== null && s.rir <= REGLES.RIR_DUR_MAX; }).length,
      rir: rir
    };
  }

  // ═══════════════════════ 3. CATALOGUE EXERCICES ═══════════════════════
  // Un seul classement (remplace MUSCLE_MAP et MUSCLE_GROUPS). Mots-cles sans accents, en minuscules ; tous les mots d'une
  // regle doivent etre presents dans le nom. La PREMIERE regle qui correspond gagne (les plus precises d'abord).
  // Noms des groupes : ceux du V1, plus Fessiers, Trapezes, Abdominaux, Lombaires.
  var P = "polyarticulaire", I = "isolation", G = "gainage";
  var CATALOGUE = [
    [["butterfly", "invers"], "Deltoïde post.", ["Trapèzes"], I],
    [["reverse", "pec"], "Deltoïde post.", ["Trapèzes"], I],
    [["oiseau"], "Deltoïde post.", ["Trapèzes"], I],
    [["face", "pull"], "Deltoïde post.", ["Trapèzes"], I],
    // 0.15.0 : l'epaule est separee en trois faisceaux (Deltoide ant. / lat. / post.) ; le groupe « Epaules » n'existe plus.
    [["elevation", "lateral"], "Deltoïde lat.", [], I],
    [["elevation", "frontal"], "Deltoïde ant.", [], I],
    [["rowing", "menton"], "Deltoïde lat.", ["Trapèzes"], P],   // avant « rowing » (sinon classe Dos)
    [["tirage", "menton"], "Deltoïde lat.", ["Trapèzes"], P],   // avant « tirage » (sinon classe Dos)
    [["developpe", "militaire"], "Deltoïde ant.", ["Triceps", "Deltoïde lat."], P],
    [["developpe", "epaule"], "Deltoïde ant.", ["Triceps", "Deltoïde lat."], P],
    [["arnold"], "Deltoïde ant.", ["Triceps", "Deltoïde lat."], P],
    [["pec", "deck"], "Pectoraux", [], I],
    [["butterfly"], "Pectoraux", [], I],
    [["ecarte"], "Pectoraux", [], I],
    [["fly"], "Pectoraux", [], I],
    [["chest", "press"], "Pectoraux", ["Triceps", "Deltoïde ant."], P],
    [["pompe"], "Pectoraux", ["Triceps", "Deltoïde ant."], P],
    // « Developpe » seul ne suffit pas (ex. developpe Arnold = deltoide ant., regle « arnold » plus haut) : seules les variantes pectoraux connues sont classees.
    [["developpe", "couche"], "Pectoraux", ["Triceps", "Deltoïde ant."], P],
    [["developpe", "incline"], "Pectoraux", ["Triceps", "Deltoïde ant."], P],
    [["developpe", "decline"], "Pectoraux", ["Triceps", "Deltoïde ant."], P],
    [["developpe", "convergent"], "Pectoraux", ["Triceps", "Deltoïde ant."], P],
    [["triceps"], "Triceps", [], I],
    [["dips"], "Triceps", ["Pectoraux", "Deltoïde ant."], P],
    [["pull-over"], "Dos", [], I],
    [["pullover"], "Dos", [], I],
    [["traction"], "Dos", ["Biceps"], P],
    [["tirage", "horizontal"], "Dos", ["Biceps", "Deltoïde post.", "Trapèzes"], P],
    [["tirage"], "Dos", ["Biceps"], P],
    [["rowing"], "Dos", ["Biceps", "Deltoïde post.", "Trapèzes"], P],
    [["shrug"], "Trapèzes", [], I],
    [["leg", "curl"], "Ischio-jambiers", [], I],
    [["curl"], "Biceps", [], I],
    [["leg", "extension"], "Quadriceps", [], I],
    [["hip", "thrust"], "Fessiers", ["Ischio-jambiers"], P],
    [["hip", "trust"], "Fessiers", ["Ischio-jambiers"], P],      // nom saisi « Hip trust machine » : reconnu tel quel, nom et historique inchanges
    [["glute", "bridge"], "Fessiers", ["Ischio-jambiers"], P],
    [["abducteur"], "Fessiers", [], I],
    [["adducteur"], "Adducteurs", [], I],
    [["deadlift", "roumain"], "Ischio-jambiers", ["Fessiers", "Lombaires"], P],
    [["romanian"], "Ischio-jambiers", ["Fessiers", "Lombaires"], P],
    [["good", "morning"], "Ischio-jambiers", ["Fessiers", "Lombaires"], P],
    [["sumo", "deadlift"], "Fessiers", ["Quadriceps", "Adducteurs", "Lombaires"], P],
    [["deadlift"], "Ischio-jambiers", ["Fessiers", "Lombaires", "Dos"], P],
    [["lower", "back"], "Lombaires", [], I],
    [["mollet"], "Mollets", [], I],
    [["calf"], "Mollets", [], I],
    [["squat"], "Quadriceps", ["Fessiers", "Adducteurs"], P],
    [["leg", "press"], "Quadriceps", ["Fessiers"], P],
    [["fente"], "Quadriceps", ["Fessiers"], P],
    [["crunch"], "Abdominaux", [], I],
    [["sit-up"], "Abdominaux", [], I],
    [["releve", "jambe"], "Abdominaux", [], I],
    [["planche"], "Abdominaux", [], G],
    [["gainage"], "Abdominaux", [], G]
  ].map(function (r) { return Object.freeze({ mots: Object.freeze(r[0]), principal: r[1], secondaires: Object.freeze(r[2]), mouvement: r[3] }); });
  var GROUPES = Object.freeze(["Pectoraux", "Deltoïde ant.", "Deltoïde lat.", "Deltoïde post.", "Triceps", "Dos", "Biceps", "Trapèzes", "Quadriceps", "Ischio-jambiers", "Fessiers", "Adducteurs", "Mollets", "Abdominaux", "Lombaires"]);
  // Groupes suivis par l'ancienne alerte « muscle non travaille » du V1 (0.15.0 : « Epaules » remplace par Deltoide ant. et lat.).
  var GROUPES_SUIVIS_V1 = Object.freeze(["Deltoïde ant.", "Deltoïde lat.", "Pectoraux", "Triceps", "Deltoïde post.", "Dos", "Biceps", "Quadriceps", "Ischio-jambiers", "Mollets", "Adducteurs"]);

  // Classement d'un exercice. options.classements : { "Nom exact": { principal, secondaires, mouvement } } choisis par l'utilisateur (prioritaires).
  // Exercice inconnu (ex. exercice perso) -> principal null, source "non_classe" : jamais devine au hasard.
  function classerExercice(nom, options) {
    var perso = options && options.classements && Object.prototype.hasOwnProperty.call(options.classements, nom) ? options.classements[nom] : null;
    if (perso && perso.principal) return { principal: perso.principal, secondaires: (perso.secondaires || []).slice(), mouvement: perso.mouvement || null, source: "utilisateur" };
    var n = sansAccents(nom);
    for (var i = 0; i < CATALOGUE.length; i++) {
      var r = CATALOGUE[i];
      if (r.mots.every(function (m) { return n.indexOf(m) !== -1; })) return { principal: r.principal, secondaires: r.secondaires.slice(), mouvement: r.mouvement, source: "catalogue" };
    }
    return { principal: null, secondaires: [], mouvement: null, source: "non_classe" };
  }

  // ═══════════════════════ 3 bis. CHOIX DE L'UTILISATEUR (0.16.0, etape 2b-1) ═══════════════════════
  // L'utilisateur peut preciser ou corriger les muscles d'un exercice. Son choix est rattache a l'EXERCICE (son nom) et a son compte,
  // jamais a une routine ni a une seance : rien n'est ecrit dans les seances, le choix est applique au moment du calcul (passe et futur).
  // Format stocke (cle locale it3_classements, propre au compte) :
  //   { version: 1, exercices: { "Nom": { principal, secondaires: [...], modifieLe } | { catalogue: true, modifieLe } } }
  // « catalogue: true » = retour au choix par defaut, garde comme trace (un ancien import ne peut pas faire revenir l'ancien choix).
  // Toute la logique (controles, fusion sans ecrasement, alias de noms) est ici ; l'interface n'appelle que ces fonctions.
  var LIBELLES_GROUPES = Object.freeze({ "Pectoraux": "Pectoraux", "Deltoïde ant.": "Épaules – avant", "Deltoïde lat.": "Épaules – côté", "Deltoïde post.": "Épaules – arrière",
    "Triceps": "Triceps", "Dos": "Dos", "Biceps": "Biceps", "Trapèzes": "Trapèzes", "Quadriceps": "Quadriceps", "Ischio-jambiers": "Ischio-jambiers", "Fessiers": "Fessiers",
    "Adducteurs": "Adducteurs", "Mollets": "Mollets", "Abdominaux": "Abdominaux", "Lombaires": "Lombaires" });
  function libelleGroupe(g) { return LIBELLES_GROUPES[g] || g; }
  function classementsVides() { return { version: 1, exercices: {} }; }
  // Lecture tolerante d'un stockage (absent, ancien, abime) : jamais d'exception, jamais de perte de ce qui est lisible.
  function lireClassements(brut) {
    var out = classementsVides(); var ex = brut && typeof brut === "object" && brut.exercices && typeof brut.exercices === "object" ? brut.exercices : null;
    if (!ex) return out;
    Object.keys(ex).forEach(function (nom) { var c = ex[nom]; if (!nom || !c || typeof c !== "object") return;
      // 0.17.0 : « confirmeLe » (synchronisation confirmee par Supabase) est conserve s'il existe ; son absence = en attente d'envoi.
      var conf = typeof c.confirmeLe === "string" && c.confirmeLe ? c.confirmeLe : null;
      if (c.catalogue === true) { out.exercices[nom] = { catalogue: true, modifieLe: typeof c.modifieLe === "string" ? c.modifieLe : null }; if (conf) out.exercices[nom].confirmeLe = conf; return; }
      if (typeof c.principal !== "string" || !c.principal) return;
      out.exercices[nom] = { principal: c.principal, secondaires: Array.isArray(c.secondaires) ? c.secondaires.filter(function (m) { return typeof m === "string" && m && m !== c.principal; }) : [],
        modifieLe: typeof c.modifieLe === "string" ? c.modifieLe : null };
      if (conf) out.exercices[nom].confirmeLe = conf; });
    return out;
  }
  // Controle d'un choix saisi : principal parmi les groupes, secondaires parmi les groupes, sans doublon et sans le principal.
  function validerClassement(principal, secondaires) {
    if (GROUPES.indexOf(principal) === -1) return null;
    var vus = {}; var sec = (Array.isArray(secondaires) ? secondaires : []).filter(function (m) { if (GROUPES.indexOf(m) === -1 || m === principal || vus[m]) return false; vus[m] = true; return true; });
    return { principal: principal, secondaires: GROUPES.filter(function (g) { return sec.indexOf(g) !== -1; }) };
  }
  // Nouveau stockage avec le choix de l'utilisateur pour un exercice (objet NEUF ; l'ancien n'est pas modifie).
  // choix = { principal, secondaires } ou { catalogue: true }. Retour : le stockage, ou null si le choix est invalide.
  function choisirClassement(stock, nom, choix, maintenant) {
    if (typeof nom !== "string" || !nom.trim()) return null;
    var base = lireClassements(stock), quand = (maintenant instanceof Date ? maintenant : new Date(isFinite(maintenant) ? maintenant : Date.now())).toISOString();
    if (choix && choix.catalogue === true) { base.exercices[nom] = { catalogue: true, modifieLe: quand }; return base; }
    var v = validerClassement(choix && choix.principal, choix && choix.secondaires); if (!v) return null;
    base.exercices[nom] = { principal: v.principal, secondaires: v.secondaires, modifieLe: quand }; return base;
  }
  // Choix de l'utilisateur pour un exercice (null = rien, ou retour au catalogue). alias : { ancienNom: nomCorrige } (corrections de noms de l'appli).
  function choixUtilisateur(stock, nom, alias) {
    var ex = lireClassements(stock).exercices; var n = alias && Object.prototype.hasOwnProperty.call(alias, nom) ? alias[nom] : nom;
    var c = ex[n] || ex[nom]; return c && !c.catalogue ? c : null;
  }
  // Conversion en options.classements du moteur (seuls les choix valides et actifs). Les anciens noms corriges par l'appli (alias) suivent
  // le choix du nom corrige. Un choix dont un groupe n'existe plus (ex. ancien « Epaules ») est ignore dans les calculs mais reste stocke.
  function classementsMoteur(stock, alias) {
    var ex = lireClassements(stock).exercices, out = {};
    Object.keys(ex).forEach(function (nom) { var c = ex[nom]; if (c.catalogue) return; var v = validerClassement(c.principal, c.secondaires);
      if (!v || v.secondaires.length !== c.secondaires.length) return; out[nom] = { principal: v.principal, secondaires: v.secondaires }; });
    if (alias && typeof alias === "object") Object.keys(alias).forEach(function (ancien) { var nv = alias[ancien]; if (out[nv] && !out[ancien] && !ex[ancien]) out[ancien] = out[nv]; });
    return out;
  }
  // Choix devenus inutilisables (groupe disparu) : a revoir par l'utilisateur, jamais supprimes.
  function classementsARevoir(stock) {
    var ex = lireClassements(stock).exercices;
    return Object.keys(ex).filter(function (nom) { var c = ex[nom]; if (c.catalogue) return false; var v = validerClassement(c.principal, c.secondaires); return !v || v.secondaires.length !== c.secondaires.length; });
  }
  // Fusion d'un import dans le stockage local : on AJOUTE seulement. Un exercice deja choisi sur l'appareil (y compris « catalogue »)
  // garde son choix ; les differences sont comptees, jamais appliquees. Rien n'est supprime. Retour : objet NEUF + resume.
  function fusionnerClassements(local, importe) {
    var res = lireClassements(local), imp = lireClassements(importe).exercices, ajoutes = 0, conserves = 0, identiques = 0, invalides = 0;
    Object.keys(imp).forEach(function (nom) { var l = res.exercices[nom], i = imp[nom];
      // Un choix importe illisible pour cette version (groupe inconnu) n'est pas ajoute ; un choix local, lui, n'est jamais retire.
      if (!i.catalogue) { var v = validerClassement(i.principal, i.secondaires); if (!v || v.secondaires.length !== i.secondaires.length) { invalides++; return; } }
      if (!l) { var ajout = etendre({}, i); delete ajout.confirmeLe; res.exercices[nom] = ajout; ajoutes++; return; } // un choix importe part en attente d'envoi
      var memes = !!l.catalogue === !!i.catalogue && (l.catalogue || (l.principal === i.principal && JSON.stringify(l.secondaires) === JSON.stringify(i.secondaires)));
      if (memes) identiques++; else conserves++; });
    return { classements: res, ajoutes: ajoutes, conserves: conserves, identiques: identiques, invalides: invalides, change: ajoutes > 0 };
  }

  // ═══════════════════════ 3 ter. SYNCHRONISATION CLOUD DES CHOIX (0.17.0, etape 2b-2) ═══════════════════════
  // Fonctions PURES : elles ne lisent et n'ecrivent rien (ni stockage, ni reseau). L'appli leur passe ce qu'elle a lu et ecrit ce qu'elles rendent.
  // Regles (architecture validee le 26/11) :
  //   - le choix local reste la reference de l'appareil ; il n'est JAMAIS remplace sur un echec, une erreur ou une reponse vide ;
  //   - seule une ligne renvoyee par Supabase, valide, plus recente (ou de meme date : la base garde la premiere enregistree) peut le remplacer,
  //     et seulement APRES que la version remplacee a ete ecrite et relue dans le journal local ;
  //   - un choix est « confirme » (confirmeLe) seulement si Supabase a renvoye exactement le meme contenu ; sinon il reste en attente ;
  //   - le journal local garde tout ; une entree ne peut le quitter qu'apres archivage confirme en base, et seulement au-dela de 200 entrees.
  var SYNCHRO = Object.freeze({ JOURNAL_MAX_ARCHIVEES: 200, LOT_MAX: 500, STATUTS_ARCHIVE_OK: Object.freeze(["archivee", "deja_archivee"]) });

  function instantChoix(iso) { var t = typeof iso === "string" ? Date.parse(iso) : NaN; return isFinite(t) ? t : -Infinity; } // sans date = le plus ancien possible
  function isoNormal(iso) { var t = instantChoix(iso); return isFinite(t) ? new Date(t).toISOString() : null; }
  function ordreGroupes(sec) { return (sec || []).slice().sort(function (a, b) { return GROUPES.indexOf(a) - GROUPES.indexOf(b); }); }
  // Contenu d'un choix, sans les dates : { catalogue: true } ou { principal, secondaires } (secondaires dans l'ordre des GROUPES).
  function contenuChoix(c) { return !c ? null : c.catalogue ? { catalogue: true } : { principal: c.principal, secondaires: ordreGroupes(c.secondaires) }; }
  function memeContenu(a, b) { return JSON.stringify(contenuChoix(a)) === JSON.stringify(contenuChoix(b)); }
  // Un choix local est envoyable s'il est lisible par la base (memes controles que le SQL). Un choix « a revoir » reste local, jamais envoye.
  function choixValide(c) {
    if (!c || typeof c !== "object") return false;
    if (c.catalogue === true) return true;
    var v = validerClassement(c.principal, c.secondaires);
    return !!v && Array.isArray(c.secondaires) && v.secondaires.length === c.secondaires.length;
  }
  // Conversion choix local -> ligne envoyee a la table exercise_classements (sans user_id : l'appli l'ajoute depuis la session).
  function ligneCloud(nom, c, appareil) {
    if (typeof nom !== "string" || !nom || nom.length > 200 || !choixValide(c)) return null;
    var l = { nom: nom, catalogue: c.catalogue === true, principal: c.catalogue ? null : c.principal, secondaires: c.catalogue ? [] : ordreGroupes(c.secondaires),
      modifie_le: isoNormal(c.modifieLe) || new Date(0).toISOString() };
    if (typeof appareil === "string" && appareil) l.appareil = appareil.slice(0, 200);
    return l;
  }
  // Conversion ligne cloud -> choix local. Ligne illisible (groupe inconnu, format abime, date absente) -> null : jamais appliquee.
  function choixDepuisLigne(ligne) {
    if (!ligne || typeof ligne !== "object" || typeof ligne.nom !== "string" || !ligne.nom) return null;
    var quand = isoNormal(ligne.modifie_le); if (!quand) return null;
    if (ligne.catalogue === true) return (ligne.principal === null || ligne.principal === undefined) && Array.isArray(ligne.secondaires) && ligne.secondaires.length === 0 ? { catalogue: true, modifieLe: quand } : null;
    if (ligne.catalogue !== false || !Array.isArray(ligne.secondaires)) return null;
    if (!ligne.secondaires.every(function (m) { return typeof m === "string"; })) return null;
    var c = { principal: ligne.principal, secondaires: ligne.secondaires.slice(), modifieLe: quand };
    return choixValide(c) ? { principal: c.principal, secondaires: ordreGroupes(c.secondaires), modifieLe: quand } : null;
  }
  function enAttenteEnvoi(c) { return !c.confirmeLe; }
  // Choix a envoyer : valides et pas encore confirmes par Supabase, au plus LOT_MAX.
  function aEnvoyer(stock, appareil) {
    var ex = lireClassements(stock).exercices, out = [];
    Object.keys(ex).sort().forEach(function (nom) { var c = ex[nom]; if (out.length >= SYNCHRO.LOT_MAX || !enAttenteEnvoi(c)) return; var l = ligneCloud(nom, c, appareil); if (l) out.push(l); });
    return out;
  }

  // ── Journal local (it3_classements_journal) ──
  function journalVide() { return { version: 1, entrees: [] }; }
  // Lecture tolerante : une entree abimee est GARDEE telle quelle (elle ne sera simplement jamais archivee ni purgee).
  function lireJournal(brut) { var j = journalVide(); if (brut && typeof brut === "object" && Array.isArray(brut.entrees)) j.entrees = brut.entrees.filter(function (e) { return e && typeof e === "object"; }).map(function (e) { return JSON.parse(JSON.stringify(e)); }); return j; }
  // Cle d'entree de journal : tiree au hasard PAR L'APPLI (options.nouvelleCle, ex. crypto.randomUUID) ; le moteur n'a pas de hasard cache.
  function cleUnique(journal, generer) { if (typeof generer !== "function") throw new Error("options.nouvelleCle manquante"); var prises = {}; journal.entrees.forEach(function (e) { if (e.cle) prises[e.cle] = true; (e.clesPrecedentes || []).forEach(function (k) { prises[k] = true; }); });
    for (var essai = 0; essai < 20; essai++) { var k = generer(); if (typeof k === "string" && k && k.length <= 100 && !prises[k]) return k; }
    throw new Error("cle de journal impossible a generer"); }
  // Copie propre d'un choix pour le journal (sans l'etat de synchronisation).
  function versionJournal(nom, c) { var v = { nom: nom }; if (c.catalogue) v.catalogue = true; else { v.principal = c.principal; v.secondaires = (c.secondaires || []).slice(); } v.modifieLe = c.modifieLe || null; return v; }
  // Ajout d'entrees au journal (objet NEUF). Une entree deja presente au contenu identique (archivee ou non) n'est pas dupliquee.
  function ajouterAuJournal(journal, entrees) {
    var j = lireJournal(journal);
    (entrees || []).forEach(function (e) {
      var deja = j.entrees.some(function (x) { return x.nom === e.nom && JSON.stringify(x.ancienne) === JSON.stringify(e.ancienne) && JSON.stringify(x.nouvelle) === JSON.stringify(e.nouvelle); });
      if (!deja) j.entrees.push(JSON.parse(JSON.stringify(e)));
    });
    return j;
  }
  // Le journal relu contient-il bien toutes ces entrees, a l'identique ? (condition pour remplacer un choix local)
  function journalContient(relu, entrees) {
    var j = lireJournal(relu);
    return (entrees || []).every(function (e) { return j.entrees.some(function (x) { return x.nom === e.nom && JSON.stringify(x.ancienne) === JSON.stringify(e.ancienne) && JSON.stringify(x.nouvelle) === JSON.stringify(e.nouvelle); }); });
  }

  // ── Reception (cloud -> appareil) ──
  // Retour : { classements (NEUF), journal: entrees a ecrire AVANT d'appliquer, remplaces: noms, ajoutes, confirmes, ignores (lignes illisibles), aEnvoyer: noms }
  // options : { maintenant, nouvelleCle }. Le stockage recu n'est jamais modifie.
  function fusionnerCloud(stockLocal, lignesCloud, options) {
    options = options || {};
    var maintenant = (options.maintenant instanceof Date ? options.maintenant : new Date(isFinite(options.maintenant) ? options.maintenant : Date.now())).toISOString();
    var res = lireClassements(stockLocal), entrees = [], remplaces = [], ajoutes = [], confirmes = [], ignores = [], journalCles = { entrees: (options.journal && lireJournal(options.journal).entrees) || [] };
    var vus = {};
    (Array.isArray(lignesCloud) ? lignesCloud : []).forEach(function (ligne) {
      var cloud = choixDepuisLigne(ligne); if (!cloud) { ignores.push(ligne && ligne.nom ? String(ligne.nom) : "?"); return; }
      var nom = ligne.nom; if (vus[nom]) return; vus[nom] = true;
      var local = res.exercices[nom];
      if (!local) { cloud.confirmeLe = maintenant; res.exercices[nom] = cloud; ajoutes.push(nom); return; }
      var tl = instantChoix(local.modifieLe), tc = instantChoix(cloud.modifieLe);
      if (memeContenu(local, cloud)) {
        if (tl === tc) { if (!local.confirmeLe) { local.confirmeLe = maintenant; confirmes.push(nom); } return; }
        if (tc > tl) { cloud.confirmeLe = maintenant; res.exercices[nom] = cloud; confirmes.push(nom); } // meme contenu, date du cloud adoptee : rien d'ecarte
        else delete local.confirmeLe;                                                                     // appareil plus recent : a renvoyer
        return;
      }
      if (tl > tc) { delete local.confirmeLe; return; }                                                   // appareil plus recent : garde, renvoye
      // Cloud plus recent, ou meme date (la base garde la premiere version enregistree) : le cloud gagne, la version locale va au journal.
      var e = { cle: cleUnique({ entrees: journalCles.entrees.concat(entrees) }, options.nouvelleCle), clesPrecedentes: [], nom: nom,
        ancienne: versionJournal(nom, local), nouvelle: versionJournal(nom, cloud), raison: tl === tc ? "meme_date_cloud_garde" : "cloud_plus_recent", survenuLe: maintenant };
      entrees.push(e); cloud.confirmeLe = maintenant; res.exercices[nom] = cloud; remplaces.push(nom);
    });
    var envoi = aEnvoyer(res).map(function (l) { return l.nom; });
    return { classements: res, journal: entrees, remplaces: remplaces, ajoutes: ajoutes, confirmes: confirmes, ignores: ignores, aEnvoyer: envoi,
      change: entrees.length > 0 || ajoutes.length > 0 || confirmes.length > 0 };
  }

  // ── Envoi (appareil -> cloud) ──
  // envoyees : lignes envoyees (aEnvoyer) ; renvoyees : lignes renvoyees par Supabase (telles qu'enregistrees). Une ligne absente, une erreur
  // ou une reponse vide ne confirme rien. Une ligne renvoyee DIFFERENTE (un autre appareil avait deja ecrit) passe par fusionnerCloud.
  function confirmerEnvoi(stockLocal, envoyees, renvoyees, options) {
    options = options || {};
    var maintenant = (options.maintenant instanceof Date ? options.maintenant : new Date(isFinite(options.maintenant) ? options.maintenant : Date.now())).toISOString();
    var res = lireClassements(stockLocal), confirmes = [], aFusionner = [], parNom = {};
    (Array.isArray(renvoyees) ? renvoyees : []).forEach(function (l) { if (l && typeof l.nom === "string") (parNom[l.nom] = parNom[l.nom] || []).push(l); });
    (Array.isArray(envoyees) ? envoyees : []).forEach(function (env) {
      var rets = parNom[env.nom]; if (!rets || rets.length !== 1) return;                       // absente ou ambigue : reste en attente
      var ret = choixDepuisLigne(rets[0]), local = res.exercices[env.nom]; if (!ret || !local) return;
      var envChoix = choixDepuisLigne(env); if (!envChoix) return;
      // Le choix local doit etre encore celui qui a ete envoye (l'utilisateur a pu le changer pendant l'envoi).
      if (!memeContenu(local, envChoix) || isoNormal(local.modifieLe || new Date(0).toISOString()) !== envChoix.modifieLe) return;
      if (memeContenu(ret, envChoix)) {
        // Meme contenu : confirme. Si la base a ramene une date future, l'appareil adopte la date de la base.
        if (instantChoix(ret.modifieLe) !== instantChoix(envChoix.modifieLe)) local.modifieLe = ret.modifieLe;
        local.confirmeLe = maintenant; confirmes.push(env.nom); return;
      }
      aFusionner.push(rets[0]);
    });
    var fus = fusionnerCloud(res, aFusionner, { maintenant: options.maintenant, nouvelleCle: options.nouvelleCle, journal: options.journal });
    return { classements: fus.classements, journal: fus.journal, confirmes: confirmes, remplaces: fus.remplaces, ignores: fus.ignores,
      change: confirmes.length > 0 || fus.change };
  }

  // ── Archivage du journal local en base (fonction archiver_versions_ecartees) ──
  // Ligne d'archive construite UNIQUEMENT a partir de l'entree stockee : un renvoi est toujours identique au premier envoi.
  function ligneArchive(e) { return { nom: e.nom, cle_locale: e.cle, survenu_le: e.survenuLe, gardee: e.nouvelle || null, ecartee: e.ancienne }; }
  function archivable(e) { return !!e && !e.archiveeLe && typeof e.cle === "string" && e.cle && typeof e.nom === "string" && e.nom && e.ancienne && typeof e.ancienne === "object" && isoNormal(e.survenuLe); }
  // Lot a envoyer : [{ position, cle, ligne }]. Les entrees abimees ne sont jamais envoyees (et donc jamais purgees).
  function aArchiver(journal, max) {
    var j = lireJournal(journal), lot = [];
    j.entrees.forEach(function (e) { if (lot.length < (max || SYNCHRO.LOT_MAX) && archivable(e)) lot.push({ position: lot.length, cle: e.cle, ligne: ligneArchive(e) }); });
    return lot;
  }
  // Confirmation ligne par ligne. Une entree n'est marquee archivee que si la reponse contient EXACTEMENT une ligne a sa position,
  // avec sa cle exacte et le statut « archivee » ou « deja_archivee ». « cle_en_conflit » : entree gardee, nouvelle cle, ancienne conservee.
  function confirmerArchivage(journal, lot, reponse, options) {
    options = options || {};
    var maintenant = (options.maintenant instanceof Date ? options.maintenant : new Date(isFinite(options.maintenant) ? options.maintenant : Date.now())).toISOString();
    var j = lireJournal(journal), archivees = [], conflits = [], refusees = [], sansReponse = [];
    var parPos = {}; (Array.isArray(reponse) ? reponse : []).forEach(function (r) { if (r && Number.isInteger(r.indice)) (parPos[r.indice] = parPos[r.indice] || []).push(r); });
    (Array.isArray(lot) ? lot : []).forEach(function (item) {
      var rs = parPos[item.position]; var e = j.entrees.filter(function (x) { return x.cle === item.cle && !x.archiveeLe; })[0];
      if (!e || !rs || rs.length !== 1 || rs[0].cle !== item.cle) { sansReponse.push(item.cle); return; }
      if (JSON.stringify(ligneArchive(e)) !== JSON.stringify(item.ligne)) { sansReponse.push(item.cle); return; } // l'entree a change depuis l'envoi
      var st = rs[0].statut;
      if (SYNCHRO.STATUTS_ARCHIVE_OK.indexOf(st) !== -1) { e.archiveeLe = maintenant; archivees.push(item.cle); return; }
      if (st === "cle_en_conflit") { var nv = cleUnique(j, options.nouvelleCle); e.clesPrecedentes = (e.clesPrecedentes || []).concat([e.cle]); e.cle = nv; conflits.push(item.cle); return; }
      if (st === "refusee") { refusees.push(item.cle); return; }
      sansReponse.push(item.cle);
    });
    return { journal: j, archivees: archivees, conflits: conflits, refusees: refusees, sansReponse: sansReponse, change: archivees.length > 0 || conflits.length > 0 };
  }
  // ── Deroulement complet d'une synchronisation ──
  // L'appli fournit les entrees/sorties (io) ; TOUTE la logique et l'ordre de securite sont ici, testes avec de faux io.
  //   io.compte()              -> identifiant du compte actif (la synchro s'arrete s'il change pendant un appel reseau)
  //   io.lireStock() / io.ecrireStock(s) -> lecture / ecriture du stockage local des choix (ecrire rend true si l'ecriture a reussi)
  //   io.lireJournal() / io.ecrireJournal(j)
  //   io.lireCloud()           -> Promise<lignes du compte>   ; io.envoyer(lignes) -> Promise<lignes enregistrees>
  //   io.archiver(lignes)      -> Promise<[{ indice, cle, statut }]>
  // Ordre : reception, envoi, archivage, purge. Apres CHAQUE attente reseau, le stockage est RELU (l'utilisateur a pu changer un choix entre-temps),
  // puis tout est calcule et ecrit sans nouvelle attente. Toute erreur arrete l'etape en cours sans rien retirer de l'appareil.
  function synchroniserClassements(io, options) {
    options = options || {};
    var rapport = { recus: 0, ajoutes: [], remplaces: [], confirmes: [], archivees: [], conflitsCle: [], refusees: [], retirees: 0, erreurs: [], interrompu: false };
    var compte0 = io.compte();
    function horloge() { return options.horloge ? options.horloge() : Date.now(); }
    function memeCompte() { if (io.compte() !== compte0) { rapport.interrompu = true; return false; } return true; }
    // Applique un resultat de fusion : journal d'abord (ecrit ET relu a l'identique), choix ensuite (ecrit ET relu).
    function appliquer(res) {
      if (res.journal.length) {
        var j = ajouterAuJournal(io.lireJournal(), res.journal);
        if (!io.ecrireJournal(j) || !journalContient(io.lireJournal(), res.journal)) { rapport.erreurs.push("journal_non_ecrit"); return false; }
      }
      if (!res.change) return true;
      if (!io.ecrireStock(res.classements) || JSON.stringify(lireClassements(io.lireStock())) !== JSON.stringify(lireClassements(res.classements))) { rapport.erreurs.push("choix_non_ecrits"); return false; }
      return true;
    }
    function etape(nom, attente, suite) {
      var p; try { p = attente(); } catch (e) { rapport.erreurs.push(nom + ":" + (e && e.message || e)); return Promise.resolve(false); }
      return Promise.resolve(p).then(function (r) { if (!memeCompte()) return false; return suite(r); }, function (e) { rapport.erreurs.push(nom + ":" + (e && e.message || e)); return false; });
    }
    var opts = function () { return { maintenant: horloge(), nouvelleCle: options.nouvelleCle, journal: io.lireJournal() }; };
    return etape("reception", function () { return io.lireCloud(); }, function (lignes) {
      if (!Array.isArray(lignes)) { rapport.erreurs.push("reception:reponse_invalide"); return false; }
      rapport.recus = lignes.length;
      var fus = fusionnerCloud(io.lireStock(), lignes, opts());
      if (!appliquer(fus)) return false;
      rapport.ajoutes = fus.ajoutes; rapport.remplaces = fus.remplaces; rapport.confirmes = fus.confirmes.slice();
      return true;
    }).then(function (ok) {
      if (!ok || rapport.interrompu) return false;
      var lot = aEnvoyer(io.lireStock(), options.appareil); if (!lot.length) return true;
      return etape("envoi", function () { return io.envoyer(lot); }, function (ret) {
        var conf = confirmerEnvoi(io.lireStock(), lot, Array.isArray(ret) ? ret : [], opts());
        if (!appliquer(conf)) return false;
        rapport.confirmes = rapport.confirmes.concat(conf.confirmes); rapport.remplaces = rapport.remplaces.concat(conf.remplaces);
        return true;
      });
    }).then(function (ok) {
      if (rapport.interrompu) return false;
      // L'archivage tourne meme si l'envoi a echoue (il ne depend pas des choix).
      var lot = aArchiver(io.lireJournal()); if (!lot.length) return ok;
      return etape("archivage", function () { return io.archiver(lot.map(function (x) { return x.ligne; })); }, function (rep) {
        var c = confirmerArchivage(io.lireJournal(), lot, rep, { maintenant: horloge(), nouvelleCle: options.nouvelleCle });
        if (c.change && (!io.ecrireJournal(c.journal) || JSON.stringify(lireJournal(io.lireJournal())) !== JSON.stringify(c.journal))) { rapport.erreurs.push("journal_non_ecrit"); return false; }
        rapport.archivees = c.archivees; rapport.conflitsCle = c.conflits; rapport.refusees = c.refusees;
        return ok;
      });
    }).then(function (ok) {
      if (rapport.interrompu) return rapport;
      var p = purgerJournal(io.lireJournal());
      if (p.retirees > 0) { if (io.ecrireJournal(p.journal)) rapport.retirees = p.retirees; else rapport.erreurs.push("purge_non_ecrite"); }
      return rapport;
    });
  }

  // Purge : ne retire QUE des entrees archivees (confirmees par la base), les plus anciennes d'abord, et seulement au-dela de max (200).
  function purgerJournal(journal, max) {
    var j = lireJournal(journal), limite = typeof max === "number" ? max : SYNCHRO.JOURNAL_MAX_ARCHIVEES, retirees = 0;
    var enTrop = j.entrees.length - limite; if (enTrop <= 0) return { journal: j, retirees: 0 };
    j.entrees = j.entrees.filter(function (e) { if (enTrop > 0 && e.archiveeLe) { enTrop--; retirees++; return false; } return true; });
    return { journal: j, retirees: retirees };
  }

  // ═══════════════════════ 4. DIAGNOSTICS ═══════════════════════

  // Mode de mesure d'un exercice selon sa fourchette :
  //   "force" : fourchette haute <= 12 -> force estimee ; "reps" : series longues (> 12) -> travail total (tonnage) ;
  //   "aucun" : series de 100, gainage en secondes, fourchette illisible.
  function modeMesure(f) {
    if (!f || f.type !== "reps") return "aucun";
    return f.max <= REGLES.FORCE_REPS_MAX ? "force" : "reps";
  }
  function metrique(m, mode) { return mode === "force" ? m.force : m.tonnage; }

  // Ecarts entre deux seances sur les trois axes, sans les melanger.
  function axesProgression(prec, cour) {
    var memeCharge = cour.chargeMax === prec.chargeMax;
    return { charge: round1(cour.chargeMax - prec.chargeMax), reps: memeCharge ? cour.repsAChargeMax - prec.repsAChargeMax : null,
      repsTotal: cour.repsTotal - prec.repsTotal, force: cour.force - prec.force,
      forcePrecise: round1((cour.forcePrecise || 0) - (prec.forcePrecise || 0)), forceFiable: !!(prec.forceFiable && cour.forceFiable) };
  }

  // UNE definition de la progression entre deux seances d'un meme exercice (utilisee par tous les diagnostics).
  // Mode « force » (fourchette <= 12) :
  //   progression : la force estimee monte (calculee SANS arrondi : +1 rep a 22,5 kg = +0,75 kg, invisible une fois arrondi),
  //                 OU meme charge (ou plus) avec plus de repetitions au total ;
  //   regression  : la force baisse, sans hausse de charge ni de repetitions ; stable : le reste.
  // Mode « reps » (fourchette > 12, ex. 10-15, 15-20) : la force estimee n'est PAS le critere.
  //   progression en charge : charge plus lourde avec des repetitions dans la fourchette (moyenne >= bas de fourchette) ;
  //   progression en repetitions : meme charge, plus de repetitions a cette charge (aucun plafond a 12) ;
  //   regression : meme charge et moins de repetitions, ou charge plus legere et moins de travail total ; stable : le reste.
  function comparer(prec, cour, mode, fourchette) {
    if (mode === "reps") {
      var dansFourchette = !fourchette || fourchette.min === null || fourchette.min === undefined || cour.repsMoy >= fourchette.min;
      if (cour.chargeMax > prec.chargeMax) return dansFourchette ? "progression" : "stable";
      if (cour.chargeMax === prec.chargeMax) return cour.repsAChargeMax > prec.repsAChargeMax ? "progression" : cour.repsAChargeMax < prec.repsAChargeMax ? "regression" : "stable";
      return cour.tonnage < prec.tonnage ? "regression" : "stable";
    }
    var a = prec.forcePrecise !== undefined ? prec.forcePrecise : prec.force, b = cour.forcePrecise !== undefined ? cour.forcePrecise : cour.force;
    var plusDeReps = cour.repsTotal > prec.repsTotal && cour.chargeMax >= prec.chargeMax;
    if (b > a || plusDeReps) return "progression";
    if (b < a && cour.chargeMax <= prec.chargeMax && cour.repsTotal <= prec.repsTotal) return "regression";
    return "stable";
  }
  // Nature d'une progression : "charge", "reps" ou "force" (force estimee en hausse sans hausse de charge ni de reps).
  function natureProgression(axes) { return axes.charge > 0 ? "charge" : (axes.reps !== null ? axes.reps > 0 : axes.repsTotal > 0) ? "reps" : "force"; }

  var CODES = { "0": "progression", "1": "progression_trop_rapide", "2": "plafond", "3": "regression", "-1": "stable" };

  // Diagnostic d'un exercice sur son historique (trie ici, quel que soit l'ordre recu).
  // Retour : null (moins de 2 seances mesurables) ou
  //   { code, typeV1, mode, mesure:{precedente, derniere}, ecart, ecartRatio, ecartPct, seances, axes, nature?, derniere:{...}, perte?, seancesAuPlafond? }
  //   mesure = force estimee (mode force) ou tonnage (mode reps). Les textes et couleurs restent a l'affichage.
  function diagnostiquer(historique, fourchette) {
    var hist = (historique || []).slice().sort(function (x, y) { return (x.date || "9999") < (y.date || "9999") ? -1 : (x.date || "9999") > (y.date || "9999") ? 1 : 0; });
    var f = fourchette || (hist.length && hist[hist.length - 1].fourchette) || lireFourchette("");
    var mode = modeMesure(f);
    if (mode === "aucun") return { code: "non_applicable", typeV1: null, mode: mode, raison: f && f.type === "serie100" ? "serie_de_100" : f && f.type === "duree" ? "duree" : "fourchette_illisible" };
    var pts = hist.map(function (h) { var m = mesuresSeance(h.series); m.date = h.date; return m; }).filter(function (p) { return metrique(p, mode) > 0; });
    if (pts.length < 2) return null;
    var l = pts.length, last = pts[l - 1], prev = pts[l - 2], last3 = pts.slice(-3);
    var a = metrique(prev, mode), b = metrique(last, mode), jump = b - a, pct = jump / (a || 1), axes = axesProgression(prev, last);
    var res = function (type, extra) {
      var o = { code: CODES[String(type)], typeV1: type, mode: mode, mesure: { precedente: a, derniere: b }, ecart: round1(jump), ecartRatio: pct, ecartPct: round1(pct * 100), seances: l, axes: axes,
        derniere: { chargeMax: last.chargeMax, repsAChargeMax: last.repsAChargeMax, repsTotal: last.repsTotal, repsMoy: round1(last.repsMoy), force: last.force, forceFiable: last.forceFiable } };
      if (extra) for (var k in extra) o[k] = extra[k]; return o; };
    if (mode === "reps") {
      if (last3.length >= 3) {
        if (last3.every(function (p) { return p.chargeMax === last.chargeMax; }) && last.repsMoy >= f.max - REGLES.PLAFOND_MARGE_REPS) return res(2, { seancesAuPlafond: last3.length });
        var baisse = last3.every(function (p, i) { return i === 0 || comparer(last3[i - 1], p, mode, f) === "regression"; });
        var perteT = last3[0].tonnage - last.tonnage;
        if (baisse && perteT > last3[0].tonnage * REGLES.REGRESSION_PCT) return res(3, { perte: round1(perteT) });
      }
      var cmpR = comparer(prev, last, mode, f);
      return cmpR === "progression" ? res(0, { nature: natureProgression(axes) }) : res(-1, { performance: cmpR });
    }
    // Mode force : regles et seuils du V1.
    if (pct > REGLES.TROP_RAPIDE_PCT && jump > REGLES.TROP_RAPIDE_KG) return res(1);
    if (last3.length >= 3) {
      var maxM = Math.max.apply(null, pts.map(function (p) { return metrique(p, mode); }));
      if (last3.every(function (p) { return metrique(p, mode) >= maxM * REGLES.PLAFOND_PCT; }) && last.repsMoy >= f.max - REGLES.PLAFOND_MARGE_REPS && last.repsMoy < 20)
        return res(2, { seancesAuPlafond: last3.length });
      var enBaisse = last3.every(function (p, i) { return i === 0 || metrique(p, mode) <= metrique(last3[i - 1], mode); });
      var perte = metrique(last3[0], mode) - b;
      if (enBaisse && perte > metrique(last3[0], mode) * REGLES.REGRESSION_PCT && last.chargeMax <= prev.chargeMax && last.repsTotal <= prev.repsTotal)
        return res(3, { perte: round1(perte) });
    }
    // Derniere etape (regle V1, sur la force ARRONDIE comme les seuils ci-dessus) : force en hausse, ou plus de reps a charge egale ou plus lourde.
    if (b > a || (last.repsTotal > prev.repsTotal && last.chargeMax >= prev.chargeMax)) return res(0, { nature: natureProgression(axes), repsGagnees: b > a ? 0 : last.repsTotal - prev.repsTotal });
    // Pas de diagnostic V1 (ni alerte, ni progression arrondie) : on dit quand meme si la derniere seance est stable, en baisse ou en
    // legere hausse (meme definition que la ligne Performance), pour ne jamais afficher « meme performance » a tort.
    return res(-1, { performance: comparer(prev, last, mode, f) });
  }

  // ── Fin de seance ──
  function seriesNorm(series) { return (series || []).map(function (st) { return st && st.statutRir ? st : normaliserSerie(st); }); }
  function trierHist(h) { return (h || []).slice().sort(function (x, y) { return (x.date || "") < (y.date || "") ? -1 : (x.date || "") > (y.date || "") ? 1 : 0; }); }

  // ═══ 0.12.0 : COMPARAISON DANS LA MEME PLAGE (decisions de l'utilisateur du 26/11/2026) ═══
  // Deux performances d'un meme exercice ne sont comparables que si leurs plages de repetitions sont STRICTEMENT identiques
  // (8-12 = 8-12 ; 10-12 != 10-15). Une plage differente n'est jamais comparee : ni conseil, ni bilan, ni record, ni tendance.
  // Entree sans plage (donnees anciennes) : plage par defaut, comme partout dans le moteur (FOURCHETTE_DEFAUT).
  function memePlage(fa, fb) {
    fa = fa || lireFourchette(""); fb = fb || lireFourchette("");
    if (fa.type !== fb.type) return false;
    if (fa.type === "inconnu") return String(fa.texte) === String(fb.texte);
    return fa.min === fb.min && fa.max === fb.max;
  }
  function enFourchette(f) { return typeof f === "string" ? lireFourchette(f) : (f || lireFourchette("")); }
  function aSeriesValides(h) { return !!h && mesuresSeance(seriesNorm(h.series)).seriesValides > 0; }
  function etendre(a, b) { Object.keys(b).forEach(function (k) { a[k] = b[k]; }); return a; }
  // Entrees d'historique dans la plage donnee (copie triee ; l'historique recu n'est pas modifie).
  function historiqueMemePlage(historique, fourchette) { var f = enFourchette(fourchette); return trierHist(historique).filter(function (h) { return memePlage(h.fourchette, f); }); }
  // Historique limite a la plage de sa DERNIERE entree (lecture d'un exercice « dans sa plage actuelle »).
  function plageDeLaDerniere(historique) { var t = trierHist(historique); return t.length ? t.filter(function (h) { return memePlage(h.fourchette, t[t.length - 1].fourchette); }) : t; }
  // REGLE 1 — conseil en seance et pre-remplissage des charges : derniere seance du meme exercice, plage identique, avec au moins
  // une serie valide, datant de REFERENCE_CONSEIL_JOURS jours au plus (J-28 inclus). Au-dela, ou sans seance : AUCUN chiffre.
  // options.aujourdhui : date du jour (defaut : horloge). Retour :
  //   { statut: "ok" | "premiere_dans_plage" | "reference_trop_ancienne", reference (entree ou null), date, ageJours, fourchette, autresPlages }
  function referenceConseil(historique, fourchette, options) {
    options = options || {};
    var f = enFourchette(fourchette), auj = options.aujourdhui !== undefined && options.aujourdhui !== null ? dateLocale(options.aujourdhui) : jourParDefaut();
    var valides = trierHist(historique).filter(function (h) { return h && h.date && h.date <= auj && aSeriesValides(h); });
    var meme = valides.filter(function (h) { return memePlage(h.fourchette, f); });
    var base = { fourchette: { type: f.type, min: f.min, max: f.max, texte: texteFourchette(f) }, autresPlages: valides.length > meme.length };
    if (!meme.length) return etendre(base, { statut: "premiere_dans_plage", reference: null, date: null, ageJours: null });
    var ref = meme[meme.length - 1], age = joursEntre(ref.date, auj);
    if (age > REGLES.REFERENCE_CONSEIL_JOURS) return etendre(base, { statut: "reference_trop_ancienne", reference: null, date: ref.date, ageJours: age });
    return etendre(base, { statut: "ok", reference: ref, date: ref.date, ageJours: age });
  }

  // Bilan d'un exercice a la fin d'une seance : la seance du jour contre la precedente, avec la MEME definition que comparer()
  // (celle de l'ecran Seance en cours). Retour :
  //   { verdict: "premiere" | "progression" | "stable" | "regression", nature?, mode, axes?, precedente?, jour }
  //   mode : "force" (<= 12), "reps" (> 12) ; series de 100 et gainage sont compares en charge puis en repetitions.
  //
  // R-P3 (0.10.0) SEANCE INCOMPLETE : la seance du jour a MOINS de series analysables que la precedente (k contre n).
  //   On compare alors le MEME nombre de series : les k meilleures series de la precedente contre les k series du jour, avec la
  //   meme definition (comparer), le meme mode et la meme fourchette. Meilleures series : mode force = force estimee (sans arrondi),
  //   puis charge ; mode repetitions = charge la plus lourde, puis le plus de reps.
  //   - si ces k series sont en baisse -> verdict "regression" (vraie baisse) ;
  //   - sinon -> verdict "seance_incomplete" : ni progression ni baisse (une comparaison incomplete n'est jamais une progression).
  //   Le detail est dans out.incomplete ; out.axes decrit la comparaison a nombre de series egal.
  function meilleuresSeries(series, k, mode) {
    var v = (series || []).filter(function (st) { return st.valide; }).slice();
    var fp = function (st) { return st.charge * (1 + st.reps / 30); };
    v.sort(mode === "force" ? function (a, b) { return fp(b) - fp(a) || b.charge - a.charge || b.reps - a.reps; }
      : function (a, b) { return b.charge - a.charge || b.reps - a.reps; });
    return v.slice(0, k);
  }
  // options.exercice (0.11.0) : nom de l'exercice, pour reconnaitre une charge conventionnelle dans des series du jour brutes.
  // 0.12.0 (regle 2, bilan) : la reference est la derniere seance de la MEME plage, quel que soit son age. options.date (date de la
  // seance analysee) permet d'indiquer l'anciennete : reference { date, ageJours, ancienne } — une comparaison « ancienne »
  // (> REFERENCE_CONSEIL_JOURS) est informative, jamais un conseil. premiereDansPlage : l'exercice existe dans d'autres plages seulement.
  function bilanExercice(historiqueAvant, seriesDuJour, fourchette, options) {
    options = options || {};
    var tousAvant = trierHist(historiqueAvant), f = enFourchette(fourchette);
    var hist = tousAvant.filter(function (h) { return memePlage(h.fourchette, f); });
    var cmAvant = options.chargeMaxAvant !== undefined ? options.chargeMaxAvant : chargeMaxValide(tousAvant);
    var jourSeries = filtrerSuspectes(seriesNorm(seriesDuJour), f, { chargeMaxAvant: cmAvant, exercice: options.exercice }).series;
    var cur = mesuresSeance(jourSeries), mode = modeMesure(f), modeCmp = mode === "aucun" ? "reps" : mode;
    var uJour = uniteEntree({ series: jourSeries });
    var resume = function (m, date, u) { return { date: date || null, chargeMax: m.chargeMax, repsAChargeMax: m.repsAChargeMax, repsTotal: m.repsTotal, force: m.force, forceFiable: m.forceFiable, series: m.seriesValides, unite: u || null }; };
    var iPrev = -1; for (var i = hist.length - 1; i >= 0; i--) { if (mesuresSeance(seriesNorm(hist[i].series)).seriesValides > 0) { iPrev = i; break; } }
    var prevEntry = iPrev >= 0 ? hist[iPrev] : null;
    if (!prevEntry || cur.seriesValides === 0) return { verdict: "premiere", mode: mode, jour: resume(cur, null, uJour),
      premiereDansPlage: !prevEntry && tousAvant.some(aSeriesValides), plage: texteFourchette(f) };
    var prev = mesuresSeance(seriesNorm(prevEntry.series)), fCmp = mode === "aucun" ? null : f, uPrev = uniteEntree(prevEntry);
    // Deux seances a charge conventionnelle (ex. poids du corps) : progression en repetitions a charge constante, jamais en force estimee.
    if (uJour === "conventionnelle" && uPrev === "conventionnelle") modeCmp = "reps";
    var verdict = comparer(prev, cur, modeCmp, fCmp), axes = axesProgression(prev, cur), incomplete = null;
    if (cur.seriesValides < prev.seriesValides) {
      var k = cur.seriesValides, prevK = mesuresSeance(meilleuresSeries(seriesNorm(prevEntry.series), k, modeCmp));
      var resK = comparer(prevK, cur, modeCmp, fCmp);
      incomplete = { seriesPrecedente: prev.seriesValides, seriesJour: k, seriesComparees: k, resultatMeilleuresSeries: resK, precedenteMeilleures: resume(prevK, prevEntry.date, uPrev) };
      verdict = resK === "regression" ? "regression" : "seance_incomplete";
      axes = axesProgression(prevK, cur);
    }
    var out = { verdict: verdict, mode: mode, axes: axes, precedente: resume(prev, prevEntry.date, uPrev), jour: resume(cur, null, uJour) };
    if (incomplete) out.incomplete = incomplete;
    if (verdict === "progression") out.nature = natureProgression(axes);
    lectureTravail(out, prev, cur);
    out.comparaison = comparabiliteEntre(hist.concat([{ date: null, fourchette: f, series: jourSeries }]), iPrev, hist.length);
    var age = options.date && prevEntry.date ? joursEntre(prevEntry.date, dateLocale(options.date)) : null;
    out.reference = { date: prevEntry.date, ageJours: age, ancienne: age !== null && age > REGLES.REFERENCE_CONSEIL_JOURS };
    out.plage = texteFourchette(f);
    return out;
  }

  // Records de la seance contre TOUT l'historique de l'exercice. Le critere d'affichage reste celui du V1 (force estimee
  // > meilleure force passee + 1 %), mais le moteur dit de quel record il s'agit :
  //   chargeMax : charge jamais soulevee ; reps : plus de reps que jamais a cette charge (ou plus lourde) ;
  //   force : force estimee, avec forceFiable (meilleure serie <= 12 reps) — au-dela, c'est une estimation peu fiable.
  // Charge conventionnelle (0.11.0, options.exercice) : les series du jour ne sont comparees qu'aux series passees de la MEME unite.
  //   Series en kg : regles ci-dessus, contre les seules series passees en kg. Seance uniquement a charge conventionnelle : seul le
  //   record de repetitions compte (reps, conventionnelle: true) ; ni charge max, ni force estimee (record = record de repetitions).
  // 0.12.0 (regle 2, records) : records SEPARES PAR PLAGE (fourchette donnee : seules les seances de la meme plage comptent),
  // sur TOUT l'historique de cette plage, sans limite d'age : un record ancien reste un record.
  function recordsExercice(historiqueAvant, seriesDuJour, fourchette, options) {
    var nom = options && options.exercice, tousPasse = [];
    var hRec = fourchette ? (historiqueAvant || []).filter(function (h) { return memePlage(h.fourchette, enFourchette(fourchette)); }) : (historiqueAvant || []);
    var res = recordsDansPlage(historiqueAvant, hRec, seriesDuJour, fourchette, nom, tousPasse);
    if (res) { res.plage = fourchette ? texteFourchette(enFourchette(fourchette)) : null; res.autresPlages = (historiqueAvant || []).length - hRec.length; }
    return res;
  }
  function recordsDansPlage(historiqueAvant, hRec, seriesDuJour, fourchette, nom, tousPasse) {
    hRec.forEach(function (h) { marquerConventionnelles(seriesNorm(h.series), nom).forEach(function (st) { if (st.valide) tousPasse.push(st); }); });
    var jourTous = (fourchette ? filtrerSuspectes(seriesNorm(seriesDuJour), fourchette, { chargeMaxAvant: chargeMaxValide(historiqueAvant), exercice: nom }).series : marquerConventionnelles(seriesNorm(seriesDuJour), nom)).filter(function (st) { return st.valide; });
    var jour = jourTous.filter(function (st) { return !st.conventionnelle; }), passe = tousPasse.filter(function (st) { return !st.conventionnelle; });
    if (!jour.length) {
      var jc = jourTous.filter(function (st) { return st.conventionnelle; }), pc = tousPasse.filter(function (st) { return st.conventionnelle; });
      if (!jc.length || !pc.length) return null;
      var maxP = Math.max.apply(null, pc.map(function (p) { return p.reps; })), bestJ = jc.reduce(function (m, st) { return !m || st.reps > m.reps ? st : m; }, null);
      var rc = bestJ.reps > maxP ? { reps: bestJ.reps, charge: bestJ.charge, avant: maxP, conventionnelle: bestJ.conventionnelle } : null;
      return { record: !!rc, conventionnelle: bestJ.conventionnelle, chargeMax: null, reps: rc, force: null };
    }
    if (!passe.length) return null;
    var fp = function (st) { return st.charge * (1 + st.reps / 30); };
    var forcePasse = Math.max.apply(null, passe.map(fp)), chargePasse = Math.max.apply(null, passe.map(function (st) { return st.charge; }));
    var meilleure = jour.reduce(function (m, st) { return !m || fp(st) > fp(m) ? st : m; }, null);
    var reps = null;
    jour.forEach(function (st) { var ref = passe.filter(function (p) { return p.charge >= st.charge; }); if (!ref.length) return;
      var maxR = Math.max.apply(null, ref.map(function (p) { return p.reps; })); if (st.reps > maxR && (!reps || st.charge > reps.charge || (st.charge === reps.charge && st.reps > reps.reps))) reps = { reps: st.reps, charge: st.charge, avant: maxR }; });
    var chargeJour = Math.max.apply(null, jour.map(function (st) { return st.charge; }));
    return {
      record: jour.some(function (st) { return fp(st) > forcePasse * 1.01; }), // regle V1 du badge « nouveau record »
      chargeMax: chargeJour > chargePasse ? { charge: chargeJour, avant: chargePasse } : null,
      reps: reps,
      force: { valeur: Math.round(fp(meilleure)), avant: Math.round(forcePasse), fiable: meilleure.reps <= REGLES.FORCE_REPS_MAX, enHausse: fp(meilleure) > forcePasse }
    };
  }

  // ── Trois lectures distinctes : PERFORMANCE, VOLUME DE TRAVAIL, TENDANCE GENERALE ──
  //   performance : le verdict de comparer() (meilleure serie, reps a charge egale, force estimee) — inchange ;
  //   volume      : nombre de series valides et tonnage (charge x reps) ;
  //   tendance    : lecture combinee qui ne confond pas « une meilleure serie » avec « plus de travail au total ».
  function volumeEntre(prec, cour) {
    var dT = round1(cour.tonnage - prec.tonnage), pct = prec.tonnage > 0 ? (cour.tonnage - prec.tonnage) / prec.tonnage : 0;
    return { series: cour.seriesValides - prec.seriesValides, seriesAvant: prec.seriesValides, seriesApres: cour.seriesValides,
      tonnage: dT, tonnagePct: round1(pct * 100), sens: pct > REGLES.VOLUME_PCT ? "hausse" : pct < -REGLES.VOLUME_PCT ? "baisse" : "stable" };
  }
  // Meilleure serie (force estimee sans arrondi) : "hausse" | "egale" | "baisse".
  function meilleureSerieEntre(prec, cour) { var d = (cour.forcePrecise || 0) - (prec.forcePrecise || 0); return Math.abs(d) < 1e-9 ? "egale" : d > 0 ? "hausse" : "baisse"; }
  // Une progression « seulement par des series en plus » : plus de series, mais ni meilleure serie, ni charge plus lourde,
  // ni plus de reps par serie a la charge de travail. Ce n'est pas une meilleure performance : c'est plus de travail.
  function gainParSeriesSeules(prec, cour) {
    var moy = function (m) { return m.seriesAChargeMax ? m.repsAChargeMax / m.seriesAChargeMax : 0; };
    return cour.seriesValides > prec.seriesValides && meilleureSerieEntre(prec, cour) !== "hausse" && cour.chargeMax <= prec.chargeMax && moy(cour) <= moy(prec) + 1e-9;
  }
  var TENDANCES = Object.freeze(["progression_globale", "progression_performance", "meilleure_serie_seule", "plus_de_travail", "stable", "moins_de_travail", "performance_en_baisse", "baisse_globale"]);
  // perf : "hausse" | "stable" | "baisse" ; vol : "hausse" | "stable" | "baisse" ; parSeries : gain explique seulement par des series en plus.
  function tendanceGenerale(perf, vol, parSeries) {
    if (!perf || !vol) return null;
    if (perf === "hausse") return parSeries ? "plus_de_travail" : vol === "hausse" ? "progression_globale" : vol === "baisse" ? "meilleure_serie_seule" : "progression_performance";
    if (perf === "baisse") return vol === "baisse" ? "baisse_globale" : "performance_en_baisse";
    return vol === "hausse" ? "plus_de_travail" : vol === "baisse" ? "moins_de_travail" : "stable";
  }
  var SENS_VERDICT = { progression: "hausse", stable: "stable", regression: "baisse" };
  function lectureTravail(out, prev, cur) {
    out.volume = volumeEntre(prev, cur);
    out.meilleureSerie = meilleureSerieEntre(prev, cur);
    out.gainParSeriesSeules = out.verdict === "progression" && gainParSeriesSeules(prev, cur);
    out.tendance = tendanceGenerale(SENS_VERDICT[out.verdict], out.volume.sens, out.gainParSeriesSeules);
    return out;
  }
  // Variation relative d'une droite des moindres carres (debut -> fin), ou null (< 2 points).
  // Variation relative de la droite des moindres carres, du premier au dernier point. xs (0.12.0) : abscisses reelles (jours) ;
  // absentes, invalides ou toutes egales -> points regulierement espaces (comportement d'avant).
  function variationDroite(ys, xs) {
    var n = ys.length; if (n < 2) return null;
    var ok = Array.isArray(xs) && xs.length === n && xs.every(function (x) { return typeof x === "number" && isFinite(x); }) && xs.some(function (x) { return x !== xs[0]; });
    var X = ok ? xs : ys.map(function (y, i) { return i; });
    var mx = X.reduce(function (s, x) { return s + x; }, 0) / n, my = ys.reduce(function (s, y) { return s + y; }, 0) / n, sxy = 0, sxx = 0;
    ys.forEach(function (y, i) { sxy += (X[i] - mx) * (y - my); sxx += (X[i] - mx) * (X[i] - mx); });
    var pente = sxy / sxx, debut = my + pente * (X[0] - mx), fin = my + pente * (X[n - 1] - mx);
    return debut > 0 ? (fin - debut) / debut : 0;
  }
  function sensDe(v, seuil) { return v > seuil ? "hausse" : v < -seuil ? "baisse" : "stable"; }

  // COMPARABILITE de deux seances (entrees d'historique). Une comparaison est signalee « non fiable » si :
  //   fourchette : la fourchette a change (ex. 8-12 -> 15-20 : la charge baisse volontairement, ce n'est pas une regression) ;
  //   unite_charge : l'une des seances est a charge conventionnelle (ex. poids du corps), l'autre en kg (ou melange les deux) ;
  //   rupture_charge : la charge change de >= 20 % avec les memes reps (+-1,5) — progression ou baisse invraisemblable
  //                    d'une seance a l'autre : changement de machine, de reglage ou de facon de noter la charge probable.
  // Rien n'est fusionne, renomme ni corrige : la comparaison est seulement marquee.
  function texteFourchette(f) { f = f || {}; return f.min === null || f.min === undefined ? (f.texte || "") : f.min === f.max ? String(f.min) : f.min + "-" + f.max; }
  function comparabilite(precEntree, courEntree) {
    var raisons = [];
    if (!precEntree || !courEntree) return { fiable: true, raisons: raisons };
    var fa = precEntree.fourchette, fb = courEntree.fourchette;
    if (fa && fb && !(fa.type === fb.type && fa.min === fb.min && fa.max === fb.max)) raisons.push({ code: "fourchette", avant: texteFourchette(fa), apres: texteFourchette(fb) });
    var a = mesuresSeance(seriesNorm(precEntree.series)), b = mesuresSeance(seriesNorm(courEntree.series));
    // 0.11.0 : une charge conventionnelle (ex. 1 = poids du corps) n'est jamais comparee a une charge en kg.
    var ua = uniteEntree(precEntree), ub = uniteEntree(courEntree);
    if (ua && ub && (ua !== ub || ua === "mixte")) raisons.push({ code: "unite_charge", avant: ua, apres: ub });
    else if (a.chargeMax > 0 && b.chargeMax > 0) {
      var pct = (b.chargeMax - a.chargeMax) / a.chargeMax;
      if (Math.abs(pct) >= REGLES.RUPTURE_CHARGE_PCT && Math.abs(b.repsMoy - a.repsMoy) <= REGLES.RUPTURE_REPS_MARGE)
        raisons.push({ code: "rupture_charge", avant: a.chargeMax, apres: b.chargeMax, pct: Math.round(pct * 100) });
    }
    return { fiable: raisons.length === 0, raisons: raisons };
  }
  // Comparabilite de tous[iPrec] et tous[iCour] (historique TRIE, entrees de historiqueExercice) : comparabilite() + R-P2.
  // La comparaison est non fiable (code charge_suspecte) si l'une des deux seances, ou une seance sautee entre les deux, porte une
  // charge probablement erronee : on ne compare jamais par-dessus une periode de charges non fiables.
  function aChargeSuspecte(h) { return ((h && h.series) || []).some(function (st) { return st && st.suspecte === "charge_suspecte"; }); }
  function comparabiliteEntre(tous, iPrec, iCour) {
    var c = comparabilite(tous[iPrec], tous[iCour]), dates = [];
    for (var k = Math.max(0, iPrec); k <= iCour && k < tous.length; k++) if (aChargeSuspecte(tous[k])) dates.push(tous[k].date);
    if (!dates.length) return c;
    return { fiable: false, raisons: c.raisons.concat([{ code: "charge_suspecte", dates: dates }]) };
  }
  // Dernier bloc comparable : les seances les plus recentes reliees entre elles par des comparaisons fiables.
  // 0.12.0 : options.interruptionJours (alertes) : le bloc est aussi coupe par un ecart de plus de N jours entre deux seances
  // comparables (raison « interruption ») : apres une interruption, une nouvelle periode commence, sans alerte tiree d'avant.
  function blocComparable(historique, options) {
    var tous = trierHist(historique), idx = [], lim = options && options.interruptionJours;
    tous.forEach(function (h, i) { if (mesuresSeance(seriesNorm(h.series)).seriesValides > 0) idx.push(i); });
    if (!idx.length) return { seances: [], rupture: null };
    var cmp = function (j) { return comparabiliteEntre(tous, idx[j - 1], idx[j]); };
    var ecart = function (j) { var a = tous[idx[j - 1]].date, b = tous[idx[j]].date; return a && b ? joursEntre(a, b) : 0; };
    var coupe = function (j) { return !!lim && ecart(j) > lim; };
    var i = idx.length - 1;
    while (i > 0 && !coupe(i) && cmp(i).fiable) i--;
    var raisons = i > 0 ? (coupe(i) ? [{ code: "interruption", jours: ecart(i) }] : []).concat(cmp(i).fiable ? [] : cmp(i).raisons) : null;
    return { seances: idx.slice(i).map(function (j) { return tous[j]; }), rupture: i > 0 ? { date: tous[idx[i]].date, avant: tous[idx[i - 1]].date, raisons: raisons } : null };
  }

  // Derniere seance sans AUCUNE serie analysable (toutes a charge suspecte, inversees, aberrantes ou sans charge) : bilan
  // « non comparable » avec la raison. Jamais le resultat d'une seance plus ancienne a sa place.
  function bilanNonAnalysable(dernierBrut, derniereAnalysable, f) {
    var codes = []; seriesNorm(dernierBrut.series).forEach(function (st) { if (st.suspecte && codes.indexOf(st.suspecte) === -1) codes.push(st.suspecte); });
    var raisons = codes.length ? codes.map(function (c) { return c === "charge_suspecte" ? { code: c, dates: [dernierBrut.date] } : { code: c }; }) : [{ code: "aucune_serie_analysable" }];
    return { verdict: "non_comparable", mode: modeMesure(f), jour: { date: dernierBrut.date, series: 0 }, precedente: { date: derniereAnalysable ? derniereAnalysable.date : null },
      comparaison: { fiable: false, raisons: raisons } };
  }

  // ANALYSE UNIQUE d'un exercice, utilisee par l'ecran Fin de seance ET par l'onglet Progres : memes seances = meme resultat.
  // historique : entrees de historiqueExercice, la seance analysee en DERNIER (la seance du jour en fin de seance).
  // Retour :
  //   performance : "premiere" | "progression" | "stable" | "regression" | "seance_incomplete" (R-P3) | "non_comparable"
  //                 (derniere seance vs la precedente). Si la DERNIERE seance n'a aucune serie analysable (ex. toutes a charge
  //                 suspecte, ou sans charge), performance = "non_comparable" avec la raison : jamais le resultat d'une seance plus ancienne.
  //   bilan       : bilanExercice (avec volume, tendance, comparaison { fiable, raisons })
  //   statut      : "ok" | "historique_insuffisant" | "non_comparable" | "hors_perimetre" (pour le diagnostic)
  //   diagnostic  : diagnostiquer() sur le DERNIER BLOC COMPARABLE seulement, ou null ;
  //                 plafond atteint alors que la derniere seance progresse -> diagnostic.enProgression = true (indication positive) ;
  //                 regression sur 3 seances alors que la derniere progresse -> pas de diagnostic (meme garde partout)
  //   alerte      : le diagnostic s'il faut ALERTER (trop rapide, vrai plafond, vraie regression), sinon null
  //   bloc        : { seances, rupture } (rupture = raisons de la derniere coupure)
  // Bilan « premiere » alors que l'exercice a deja ete fait dans une AUTRE plage : premiereDansPlage, comparaison non fiable
  // (raison « fourchette », avec la date de la derniere seance dans l'autre plage). Les deux plages ne sont jamais comparees.
  function marquerPremiereDansPlage(bilan, avant, f) {
    if (!bilan || bilan.verdict !== "premiere") return bilan;
    var autres = trierHist(avant).filter(function (h) { return !memePlage(h.fourchette, f) && aSeriesValides(h); });
    if (!autres.length) return bilan;
    var pa = autres[autres.length - 1];
    bilan.premiereDansPlage = true; bilan.precedenteAutrePlage = { date: pa.date, plage: texteFourchette(pa.fourchette) };
    bilan.comparaison = { fiable: false, raisons: [{ code: "fourchette", avant: texteFourchette(pa.fourchette), apres: texteFourchette(f), premiereDansPlage: true, dateAutrePlage: pa.date }] };
    return bilan;
  }
  // 0.12.0 : l'analyse ne lit que la PLAGE de la seance analysee (options.fourchette, sinon celle de la derniere seance) : les
  // seances d'une autre plage sont ignorees (jamais comparees). Bilan : derniere seance de la meme plage, sans limite d'age, avec
  // son anciennete. Diagnostic et alerte : dernier bloc comparable SANS interruption de plus de INTERRUPTION_ALERTE_JOURS jours.
  function analyseExercice(historique, options) {
    options = options || {};
    var tous0 = trierHist(historique);
    if (!tous0.length) return { performance: "premiere", statut: "historique_insuffisant", bilan: null, diagnostic: null, alerte: null, bloc: { seances: 0, rupture: null } };
    var fFiltre = options.fourchette ? enFourchette(options.fourchette) : tous0[tous0.length - 1].fourchette;
    var tous = tous0.filter(function (h, i) { return i === tous0.length - 1 || memePlage(h.fourchette, fFiltre); }), dernierBrut = tous[tous.length - 1];
    var valide = function (h) { return mesuresSeance(seriesNorm(h.series)).seriesValides > 0; };
    var hist = tous.filter(valide);
    // Derniere seance sans serie analysable : signalee comme avant 0.12.0, quelle que soit la plage des seances precedentes.
    var histToutes = tous0.filter(valide);
    if (!hist.length && histToutes.length && !valide(dernierBrut)) hist = [histToutes[histToutes.length - 1]];
    if (!hist.length) return { performance: "premiere", statut: "historique_insuffisant", bilan: null, diagnostic: null, alerte: null, bloc: { seances: 0, rupture: null } };
    var last = hist[hist.length - 1], f = options.fourchette || last.fourchette || lireFourchette("");
    if (dernierBrut !== last) {
      var bnc = bilanNonAnalysable(dernierBrut, last, f);
      return { fourchette: f, performance: "non_comparable", statut: "non_comparable", diagnostic: null, alerte: null,
        bloc: { seances: 0, rupture: { date: dernierBrut.date, avant: last.date, raisons: bnc.comparaison.raisons } }, bilan: bnc };
    }
    // Seances precedentes AVEC celles sans serie analysable : une periode de charges suspectes entre les deux rend la comparaison non fiable.
    var bilan = bilanExercice(tous.slice(0, -1), last.series, f, { date: last.date, chargeMaxAvant: chargeMaxValide(tous0.slice(0, -1)), exercice: options.exercice });
    // Premiere seance dans cette plage alors que l'exercice existe dans une autre plage : « non comparable », raison « fourchette »
    // (premiereDansPlage) — jamais comparee a l'autre plage, jamais lue comme une premiere seance de l'exercice.
    marquerPremiereDansPlage(bilan, tous0.slice(0, -1), f);
    var performance = bilan.premiereDansPlage ? "non_comparable" : bilan.verdict === "premiere" ? "premiere" : (bilan.comparaison && !bilan.comparaison.fiable) ? "non_comparable" : bilan.verdict;
    var bc = blocComparable(tous, { interruptionJours: REGLES.INTERRUPTION_ALERTE_JOURS }), bloc = bc.seances, diag = null, statut;
    if (bilan.premiereDansPlage) { statut = "non_comparable"; bc = { seances: bloc, rupture: { date: last.date, avant: bilan.precedenteAutrePlage.date, raisons: bilan.comparaison.raisons } }; }
    else if (!(f.type === "reps" && f.max <= REGLES.DIAGNOSTIC_REPS_MAX)) statut = "hors_perimetre";
    else if (hist.length < 2) statut = "historique_insuffisant";
    else if (bloc.length < 2) statut = "non_comparable";
    else {
      statut = "ok"; diag = diagnostiquer(bloc, f);
      if (diag && (diag.code === "plafond" || diag.code === "regression")) {
        var progresse = comparer(mesuresSeance(seriesNorm(bloc[bloc.length - 2].series)), mesuresSeance(seriesNorm(bloc[bloc.length - 1].series)), diag.mode, f) === "progression";
        if (progresse && diag.code === "regression") diag = null;
        else if (progresse && performance !== "seance_incomplete") diag.enProgression = true;
      }
      // R-P3 : une seance incomplete n'est ni une progression ni une baisse, pour le diagnostic aussi (meme definition partout) :
      // pas de « regression persistante » ni de « progression » fondee sur une seance incomplete ; la carte le dit.
      if (diag && performance === "seance_incomplete") {
        if (diag.code === "regression") diag = null;
        else if (diag.code === "progression" || diag.code === "stable") { diag.code = "stable"; diag.typeV1 = -1; diag.performance = "seance_incomplete"; diag.incomplete = bilan.incomplete; delete diag.nature; delete diag.repsGagnees; }
      }
      if (diag && diag.derniere) diag.derniere.unite = uniteEntree(bloc[bloc.length - 1]);
      // La carte « stable » suit la ligne Performance (une seule definition, R-P3 comprise).
      if (diag && diag.typeV1 === -1 && bilan.comparaison && bilan.comparaison.fiable && performance !== "premiere") diag.performance = performance;
    }
    return { fourchette: f, performance: performance, bilan: bilan, statut: statut, diagnostic: diag,
      alerte: diag && diag.typeV1 > 0 && !diag.enProgression ? diag : null, bloc: { seances: bloc.length, rupture: bc.rupture },
      plage: { texte: texteFourchette(f), seancesAutresPlages: tous0.length - tous.length } };
  }

  // Synthese d'un exercice pour l'onglet Progres (lecture seule).
  //   derniere : la derniere seance contre la precedente (bilanExercice : performance + volume + tendance) ;
  //   periode  : sur les N dernieres seances (defaut 8) : performance = meilleure serie (force estimee, « fiable » si toutes
  //              les meilleures series font <= 12 reps), volume = tonnage, et la tendance generale qui combine les deux ;
  //   pistes   : futures adaptations PREPAREES, statut "non_activee" : ni affichees, ni appliquees.
  // 0.12.0 (regle 2, tendances) : seances de la MEME plage uniquement, historique complet (aucune limite d'age), droite calculee
  // sur les VRAIES dates (un trou de 2 mois pese 2 mois) ; la periode indique du/au et l'age de la derniere performance.
  function syntheseExercice(historique, fourchette, options) {
    options = options || {};
    var tous0 = trierHist(historique);
    if (!tous0.length) return null;
    var fFiltre = fourchette ? enFourchette(fourchette) : tous0[tous0.length - 1].fourchette;
    var tous = tous0.filter(function (h, i) { return i === tous0.length - 1 || memePlage(h.fourchette, fFiltre); }), dernierBrut = tous[tous.length - 1];
    var hist = tous.filter(function (h) { return mesuresSeance(seriesNorm(h.series)).seriesValides > 0; });
    if (!hist.length) return null;
    var last = hist[hist.length - 1], f = fourchette || last.fourchette || lireFourchette("");
    var derniere = dernierBrut !== last ? bilanNonAnalysable(dernierBrut, last, f) : bilanExercice(tous.slice(0, -1), last.series, f, { date: last.date, chargeMaxAvant: chargeMaxValide(tous0.slice(0, -1)) });
    if (dernierBrut === last) marquerPremiereDansPlage(derniere, tous0.slice(0, -1), f);
    // Fenetre : les N dernieres seances du dernier BLOC COMPARABLE (meme fourchette, pas de rupture de charge) : un changement de
    // programme (ex. 8-12 -> 15-20 avec une charge plus legere) ou de machine n'est pas lu comme une baisse de performance.
    var bc = blocComparable(tous), bloc = bc.seances.length ? bc.seances : [last];
    var n = int(options.seances) || REGLES.SYNTHESE_SEANCES, fen = bloc.slice(-n), ms = fen.map(function (h) { return mesuresSeance(seriesNorm(h.series)); });
    var periode = null;
    if (fen.length >= 3) {
      var xs = fen.map(function (h) { return h.date ? joursEntre(fen[0].date, h.date) : null; });
      var vp = variationDroite(ms.map(function (m) { return m.forcePrecise; }), xs), vv = variationDroite(ms.map(function (m) { return m.tonnage; }), xs);
      var perf = { sens: sensDe(vp, REGLES.TENDANCE_PCT), variationPct: round1(vp * 100), fiable: ms.every(function (m) { return m.forceFiable; }),
        debut: Math.round(ms[0].forcePrecise), fin: Math.round(ms[ms.length - 1].forcePrecise) };
      var vol = { sens: sensDe(vv, REGLES.VOLUME_PCT), variationPct: round1(vv * 100),
        seriesDebut: ms[0].seriesValides, seriesFin: ms[ms.length - 1].seriesValides };
      var aujS = options.aujourdhui !== undefined ? dateLocale(options.aujourdhui) : jourParDefaut();
      periode = { seances: fen.length, fourchette: texteFourchette(f), du: fen[0].date, au: last.date, performance: perf, volume: vol, tendance: tendanceGenerale(perf.sens, vol.sens, false),
        joursCouverts: fen[0].date && last.date ? joursEntre(fen[0].date, last.date) : null, ageDerniereJours: last.date ? joursEntre(last.date, aujS) : null };
    }
    var out = { mode: modeMesure(f), derniere: derniere, periode: periode, rupture: bc.rupture, seancesComparables: bc.seances.length };
    out.pistes = pistesAdaptation(options.diagnostic || null, out);
    return out;
  }

  // FUTURES ADAPTATIONS (preparees, NON activees) : de simples objets de donnees. Le moteur ne les applique jamais ;
  // l'application ne les affiche pas encore. Plus tard, chacune sera proposee a l'utilisateur, qui seul decidera.
  function pistesAdaptation(diagnostic, synthese) {
    var p = [], add = function (code, raison) { p.push(Object.freeze({ code: code, raison: raison, statut: "non_activee" })); };
    var c = diagnostic && diagnostic.code;
    if (c === "plafond") add("monter_charge", "plafond");
    if (c === "progression_trop_rapide") add("consolider_charge", "progression_trop_rapide");
    if (c === "regression") add("alleger_charge", "regression");
    var d = synthese && synthese.derniere;
    if (d && d.volume && d.volume.series < 0 && (d.tendance === "meilleure_serie_seule" || d.tendance === "moins_de_travail")) add("retablir_series", d.tendance);
    if (synthese && synthese.periode && synthese.periode.tendance === "baisse_globale") add("verifier_recuperation", "baisse_globale");
    return Object.freeze(p);
  }

  // Tendance sur toutes les seances d'une periode (ex. un cycle) : droite des moindres carres sur la mesure principale.
  // Retour : { sens: "hausse" | "baisse" | "stable", variationPct, seances } ou null (< 2 seances mesurables).
  // 0.12.0 : seances de la MEME plage seulement (celle donnee, sinon celle de la derniere seance), toutes dates confondues,
  // abscisses = vraies dates. Retour enrichi de la periode (du, au).
  function tendance(historique, fourchette) {
    var tous = trierHist(historique);
    var f = fourchette || (tous.length && tous[tous.length - 1].fourchette) || lireFourchette("");
    var mode = modeMesure(f); if (mode === "aucun") return null;
    var pts = tous.filter(function (h) { return memePlage(h.fourchette, f); }).map(function (h) { return { d: h.date, y: metrique(mesuresSeance(h.series), mode) }; }).filter(function (p) { return p.y > 0; });
    var n = pts.length; if (n < 2) return null;
    var xs = pts.map(function (p) { return p.d && pts[0].d ? joursEntre(pts[0].d, p.d) : null; });
    var variation = variationDroite(pts.map(function (p) { return p.y; }), xs);
    return { sens: variation > REGLES.TENDANCE_PCT ? "hausse" : variation < -REGLES.TENDANCE_PCT ? "baisse" : "stable", variationPct: round1(variation * 100), mode: mode, seances: n,
      du: pts[0].d, au: pts[n - 1].d };
  }

  // Conseil de double progression pour la PROCHAINE seance (port fidele de getProgressionTip du V1, sans texte).
  // historique : entrees de historiqueExercice ; options.seriesPrevues : series de la ROUTINE de l'utilisateur (defaut 3) ;
  // options.fourchette : texte ou objet (defaut : celle de la derniere seance).
  // Retour : null ou { action, ... , rir:{ moyen, note, fiable, statuts } }. Actions :
  //   "serie100" | "augmenter_charge" {charge, increment, nouvelleCharge, repsCible} | "ajouter_rep" {serie, reps, charge, serieNonFaite, ensuiteCharge}
  //   | "maintenir" {charge, repsMin} | "reduire_charge" {pctMin:5, pctMax:10, rirMin:4} | "consolider" {charge}
  // 0.19.0 : la seance de reference suit-elle une HAUSSE DE CHARGE (charge plus lourde que la seance precedente, meme plage) ?
  // Si oui : { chargeAvant, charge, repsMoy, sousLeBas, evaluation } avec evaluation :
  //   "adaptee"            : repetitions dans la fourchette ;
  //   "sous_le_bas"        : repetitions sous le bas de fourchette, RIR non saisi : AUCUNE conclusion, la progression continue ;
  //   "trop_lourde_probable": sous le bas de fourchette ET RIR reellement saisi sur toutes les series, moyen <= RIR_BAS (1) ;
  //   "marge"              : RIR reellement saisi sur toutes les series, moyen >= RIR_HAUT (4) : la charge semble facile.
  // Information seulement : le conseil (+1 rep) n'est jamais bloque par le RIR.
  function apresHausse(hist, dernier, f, valides, rir) {
    if (!dernier || !dernier.date || f.type !== "reps" || !valides.length) return null;
    var avant = trierHist(hist).filter(function (h) { return h.date && h.date < dernier.date && memePlage(h.fourchette, f) && aSeriesValides(h); });
    if (!avant.length) return null;
    var p = mesuresSeance(seriesNorm(avant[avant.length - 1].series)), c = mesuresSeance(valides);
    if (!(c.chargeMax > p.chargeMax) || valides.some(function (st) { return st.conventionnelle; })) return null;
    var sous = c.repsMoy < f.min, rirOk = rir.fiable && rir.statuts && rir.statuts.saisi === valides.length;
    var ev = rirOk && sous && rir.moyen <= REGLES.RIR_BAS ? "trop_lourde_probable" : rirOk && rir.moyen >= REGLES.RIR_HAUT ? "marge" : sous ? "sous_le_bas" : "adaptee";
    return { chargeAvant: p.chargeMax, charge: c.chargeMax, repsMoy: round1(c.repsMoy), sousLeBas: sous, rirUtilise: !!rirOk, evaluation: ev };
  }
  function conseilProgression(historique, options) {
    options = options || {};
    var hist = (historique || []).slice().sort(function (x, y) { return (x.date || "") < (y.date || "") ? -1 : (x.date || "") > (y.date || "") ? 1 : 0; });
    if (!hist.length && !Array.isArray(options.dernieresSeries)) return null;
    var dernier = hist.length ? hist[hist.length - 1] : { date: null, fourchette: null, series: [] };
    // 0.12.0 REGLE 1 : sans series fournies par l'ecran, la reference est la derniere seance de la MEME plage, de 28 jours au plus.
    // Sinon : { action: "aucune_reference", raison } — aucun chiffre (jamais un conseil tire d'une autre plage ou d'une seance ancienne).
    var fOpt = typeof options.fourchette === "string" ? lireFourchette(options.fourchette) : (options.fourchette || dernier.fourchette || lireFourchette(""));
    if (fOpt.type !== "reps" && fOpt.type !== "serie100") return null; // gainage en secondes, fourchette illisible : jamais de conseil (inchange)
    // 0.19.0 : charge ACCEPTEE par l'utilisateur (proposition du coach, options.chargeAcceptee = chargeCibleActive de la routine) :
    // elle devient la reference de la seance ; cible de repetitions = BAS de la fourchette de l'exercice. Aucun autre calcul.
    var acceptee = num(options.chargeAcceptee);
    if (acceptee > 0 && fOpt.type === "reps") {
      var avantH = referenceConseil(hist, fOpt, { aujourdhui: options.aujourdhui });
      var chAvant = avantH.statut === "ok" ? mesuresSeance(avantH.reference.series).chargeMax : null;
      return { action: "nouvelle_charge", charge: acceptee, chargeAvant: chAvant || null, repsCible: fOpt.min, repsMax: fOpt.max,
        fourchette: { min: fOpt.min, max: fOpt.max, type: fOpt.type }, rir: { moyen: null, note: null, fiable: false, statuts: null } };
    }
    if (!Array.isArray(options.dernieresSeries)) {
      var rc = referenceConseil(hist, options.fourchette !== undefined && options.fourchette !== null ? options.fourchette : dernier.fourchette, { aujourdhui: options.aujourdhui });
      if (rc.statut !== "ok") return rc.statut === "reference_trop_ancienne" || rc.autresPlages
        ? { action: "aucune_reference", raison: rc.statut, date: rc.date, ageJours: rc.ageJours, fourchette: rc.fourchette } : null;
      dernier = rc.reference;
    }
    // L'ecran peut fournir les series de reference (comportement V1 : « lastSets » de la seance en cours).
    if (Array.isArray(options.dernieresSeries)) dernier = { date: dernier.date, fourchette: dernier.fourchette, series: options.dernieresSeries.map(function (st) { return st && st.statutRir ? st : normaliserSerie(st); }) };
    var f = typeof options.fourchette === "string" ? lireFourchette(options.fourchette) : (options.fourchette || dernier.fourchette || lireFourchette(""));
    var valides = (dernier.series || []).filter(function (s) { return s.valide; });
    if (!valides.length) return null;
    var connus = valides.filter(function (s) { return s.rir !== null; });
    var moyen = connus.length ? Math.round(connus.reduce(function (a, s) { return a + s.rir; }, 0) / connus.length) : null;
    var statuts = { saisi: 0, prerempli: 0, non_verifie: 0, inconnu: 0 }; valides.forEach(function (s) { statuts[s.statutRir]++; });
    var rir = { moyen: moyen, note: moyen === null ? null : moyen >= REGLES.RIR_HAUT ? "pousser" : moyen <= REGLES.RIR_BAS ? "prudence" : null,
      fiable: connus.length > 0 && statuts.saisi === connus.length, statuts: statuts };
    var avec = function (o) { o.rir = rir; o.fourchette = { min: f.min, max: f.max, type: f.type }; var ah = apresHausse(hist, dernier, f, valides, rir); if (ah) o.apresHausse = ah; return o; };
    if (f.type === "serie100") return avec({ action: "serie100" });
    if (f.type !== "reps") return null;
    var minR = f.min, maxR = f.max;
    var prevues = int(options.seriesPrevues) || REGLES.SERIES_PREVUES_DEFAUT;
    var manquantes = Math.max(0, prevues - valides.length), premierFantome = valides.length;
    var reps = valides.map(function (s) { return s.reps; });
    for (var k = 0; k < manquantes; k++) reps.push(valides[valides.length - 1].reps);
    if (options.seriesDuProgramme && int(options.seriesPrevues) && reps.length > prevues) reps = reps.slice(0, prevues); // serie retiree du programme : jamais de conseil dessus
    var charge = valides[0].charge, nb = reps.length;
    // 0.11.0 : charge conventionnelle (ex. 1 = poids du corps) : jamais d'increment en kg calcule a partir de cette valeur.
    var conv = marquerConventionnelles(valides, options.exercice).every(function (s) { return !!s.conventionnelle; });
    // options.sansDiagnostic (coach V4) : la baisse et la consolidation sont dites par la V4 ; ici, seulement la regle +1 repetition.
    if (maxR <= 15 && !options.sansDiagnostic) { // perimetre V1 du diagnostic dans le conseil (fourchette haute <= 15)
      var diag = (hist.length >= 2) ? diagnostiquer(hist, f) : null;
      if (diag && diag.code === "regression") return avec({ action: "reduire_charge", pctMin: 5, pctMax: 10, rirMin: 4, diagnostic: diag.code });
      if (diag && diag.code === "progression_trop_rapide") return avec({ action: "consolider", charge: charge, diagnostic: diag.code });
    }
    if (reps.every(function (r) { return r >= maxR; })) {
      var inc = charge >= REGLES.SEUIL_CHARGE_LOURDE ? REGLES.INCREMENT_LOURD : REGLES.INCREMENT_LEGER;
      if (conv) return avec({ action: "augmenter_charge", charge: charge, chargeConventionnelle: true, increment: null, nouvelleCharge: null, repsCible: minR });
      return avec({ action: "augmenter_charge", charge: charge, increment: inc, nouvelleCharge: Math.round((charge + inc) / inc) * inc, repsCible: minR });
    }
    var cible = -1;
    if (manquantes > 0) cible = premierFantome;
    else {
      for (var i = nb - 2; i >= 0; i--) { if (reps[i] < reps[i + 1]) { cible = i; break; } }
      if (cible === -1 && reps[nb - 1] < maxR) cible = nb - 1;
    }
    if (cible !== -1) {
      var suivant = reps[cible] + 1;
      return avec({ action: "ajouter_rep", serie: cible + 1, reps: suivant, charge: charge, chargeConventionnelle: conv || undefined, serieNonFaite: manquantes > 0 && cible >= premierFantome,
        ensuiteCharge: suivant >= maxR && reps.filter(function (r, j) { return j !== cible; }).every(function (r) { return r >= maxR; }) });
    }
    return avec({ action: "maintenir", charge: charge, chargeConventionnelle: conv || undefined, repsMin: minR });
  }

  // ═══════════════════════ 5. DOMAINES (fatigue, recuperation, volume, priorites, morphologie) ═══════════════════════

  // Fatigue ressentie : UN seul calcul, utilise par tous les ecrans.
  // Stockage (inchange) : la fiche hebdomadaire it3_fatigue = { sleep: 0-3, appetite: 0-3, ... }. La fiche par defaut et la
  // remise a zero du lundi ecrivent des 0 : un 0 stocke ne prouve donc PAS une reponse. Depuis la version 0.8.0, chaque reponse
  // donnee est marquee dans fiche._repondu[cle] = date. Lecture d'un critere :
  //   - marque + valeur 0-3            -> repondu (source « saisie ») ;
  //   - sans marque, valeur 1-3        -> repondu (ancienne fiche : seul un clic pouvait produire une valeur non nulle) ;
  //   - sans marque, 0 / vide / autre  -> NON repondu (0 par defaut, impossible a distinguer d'un vrai 0).
  // « repLoss » (perte de reps) n'est plus compte : la performance est mesuree par l'analyse objective des seances.
  // Le bonus RIR de l'onglet Bilan est supprime (RIR non verifies). Aucun niveau ne declenche de baisse de charge ou de volume.
  var FATIGUE_CRITERES = Object.freeze([
    { cle: "sleep", libelle: "Qualité du sommeil", aide: "0 = Excellent · 3 = Très mauvais" },
    { cle: "appetite", libelle: "Appétit", aide: "0 = Normal · 3 = Très diminué" },
    { cle: "motivation", libelle: "Motivation à l'entraînement", aide: "0 = Top · 3 = Aucune envie" },
    { cle: "techDegrades", libelle: "Technique qui se dégrade", aide: "0 = Stable · 3 = Beaucoup" },
    { cle: "heavyFeel", libelle: "Sensation de lourdeur", aide: "0 = Normal · 3 = Très lourd" }
  ].map(function (c) { return Object.freeze(c); }));
  var FATIGUE_NON_COMPTES = Object.freeze(["repLoss"]);
  var NIVEAUX_FATIGUE = Object.freeze(["bas", "modere", "eleve", "tres_eleve"]);
  function niveauFatigue(score) {
    var e = REGLES.FATIGUE_SEUILS;
    return score <= e[0] ? "bas" : score <= e[1] ? "modere" : score <= e[2] ? "eleve" : "tres_eleve";
  }
  function lireReponseFatigue(fiche, cle) {
    if (!fiche || typeof fiche !== "object") return null;
    var marques = fiche._repondu && typeof fiche._repondu === "object" ? fiche._repondu : null;
    var marque = !!(marques && Object.prototype.hasOwnProperty.call(marques, cle));
    var brut = fiche[cle];
    if (brut === null || brut === undefined || String(brut).trim() === "" || !/^\s*\d+\s*$/.test(String(brut))) return null;
    var v = parseInt(brut, 10);
    if (v < 0 || v > REGLES.FATIGUE_VALEUR_MAX) return null;
    if (marque) return { valeur: v, source: "saisie" };
    if (v > 0) return { valeur: v, source: "ancienne_fiche" };
    return null;
  }
  function scoreFatigue(fiche) {
    var reponses = {}, sources = {}, manquants = [], somme = 0, n = 0;
    FATIGUE_CRITERES.forEach(function (c) {
      var r = lireReponseFatigue(fiche, c.cle);
      reponses[c.cle] = r ? r.valeur : null; sources[c.cle] = r ? r.source : null;
      if (r) { somme += r.valeur; n++; } else manquants.push(c.cle);
    });
    var total = FATIGUE_CRITERES.length, statut = n === 0 ? "non_renseigne" : n < total ? "partiel" : "complet";
    var niveau = statut === "complet" ? niveauFatigue(somme) : null;
    // Questionnaire partiel : les reponses manquantes ne peuvent qu'augmenter le score -> le niveau atteint est un minimum certain.
    var niveauMinimum = statut === "non_renseigne" ? null : niveauFatigue(somme);
    return {
      statut: statut, score: n === 0 ? null : somme, max: total * REGLES.FATIGUE_VALEUR_MAX,
      repondus: n, total: total, manquants: manquants, niveau: niveau, niveauMinimum: niveauMinimum,
      fatigueElevee: niveauMinimum === "eleve" || niveauMinimum === "tres_eleve",
      reponses: reponses, sources: sources, nonComptes: FATIGUE_NON_COMPTES.slice(),
      bonusRir: 0, adaptationAutomatique: false
    };
  }
  // Nouvelle fiche apres une reponse (la fiche recue n'est jamais modifiee) : valeur + marque datee. Les autres champs
  // (dont l'ancien repLoss) sont conserves tels quels.
  function repondreFatigue(fiche, cle, valeur, date) {
    var v = parseInt(valeur, 10);
    if (!FATIGUE_CRITERES.some(function (c) { return c.cle === cle; })) throw new Error("critere fatigue inconnu : " + cle);
    if (isNaN(v) || v < 0 || v > REGLES.FATIGUE_VALEUR_MAX) throw new Error("valeur fatigue invalide : " + valeur);
    var src = fiche && typeof fiche === "object" ? fiche : {}, out = {};
    Object.keys(src).forEach(function (k) { out[k] = src[k]; });
    var marques = {}, ancien = src._repondu && typeof src._repondu === "object" ? src._repondu : {};
    Object.keys(ancien).forEach(function (k) { marques[k] = ancien[k]; });
    marques[cle] = date || null; out[cle] = v; out._repondu = marques;
    return out;
  }

  // RIR moyen des series valides sur les N derniers jours, avec sa fiabilite (combien de RIR ont vraiment ete saisis).
  function rirRecent(seancesNorm, aujourdhui, jours) {
    var sets = [];
    seancesNorm.forEach(function (s) { if (s.date && joursEntre(s.date, aujourdhui) >= 0 && joursEntre(s.date, aujourdhui) < jours) s.exercices.forEach(function (e) { e.series.forEach(function (st) { if (st.valide) sets.push(st); }); }); });
    var connus = sets.filter(function (s) { return s.rir !== null; }), saisis = connus.filter(function (s) { return s.statutRir === "saisi"; });
    var moy = function (a) { return a.length ? round1(a.reduce(function (x, s) { return x + s.rir; }, 0) / a.length) : null; };
    return { jours: jours, series: sets.length, rirConnus: connus.length, rirSaisis: saisis.length, moyen: moy(connus), moyenSaisis: moy(saisis) };
  }

  // Recuperation : par muscle principal, derniere date travaillee et jours ecoules (dates locales, jours calendaires).
  function recuperation(seancesNorm, aujourdhui, options) {
    var der = {};
    seancesNorm.forEach(function (s) { if (!s.date) return; s.exercices.forEach(function (e) {
      if (!e.series.some(function (st) { return st.valide; })) return;
      var c = classerExercice(e.nom, options); if (!c.principal) return;
      if (!der[c.principal] || s.date > der[c.principal]) der[c.principal] = s.date; }); });
    var out = {}; Object.keys(der).forEach(function (m) { out[m] = { derniereDate: der[m], jours: joursEntre(der[m], aujourdhui) }; });
    return out;
  }

  // Volume musculaire sur [aujourdhui - jours + 1 ; aujourdhui] : series valides par muscle, dont series « dures » (RIR connu <= 4)
  // et series au RIR saisi. Depuis 0.10.0 : AUCUN coefficient. Le muscle principal compte dans series / seriesDures / seriesRirSaisi ;
  // un muscle secondaire compte a part, en nombres entiers, dans .indirect (jamais additionne au direct). Exercices non classes a part.
  function volume(seancesNorm, aujourdhui, jours, options) {
    var parMuscle = {}, nonClasses = {};
    var muscle = function (m) { return parMuscle[m] = parMuscle[m] || { series: 0, seriesDures: 0, seriesRirSaisi: 0, indirect: { series: 0, seriesDures: 0, seriesRirSaisi: 0 } }; };
    var add = function (m, k, v) { muscle(m)[k] += v; }, addIndirect = function (m, k, v) { muscle(m).indirect[k] += v; };
    seancesNorm.forEach(function (s) {
      if (!s.date) return; var d = joursEntre(s.date, aujourdhui); if (d < 0 || d >= jours) return;
      s.exercices.forEach(function (e) {
        var v = e.series.filter(function (st) { return st.valide; }); if (!v.length) return;
        var c = classerExercice(e.nom, options);
        if (!c.principal) { nonClasses[e.nom] = (nonClasses[e.nom] || 0) + v.length; return; }
        var dures = v.filter(function (st) { return st.rir !== null && st.rir <= REGLES.RIR_DUR_MAX; }).length, saisis = v.filter(function (st) { return st.statutRir === "saisi"; }).length;
        add(c.principal, "series", v.length); add(c.principal, "seriesDures", dures); add(c.principal, "seriesRirSaisi", saisis);
        c.secondaires.forEach(function (m) { addIndirect(m, "series", v.length); addIndirect(m, "seriesDures", dures); addIndirect(m, "seriesRirSaisi", saisis); });
      });
    });
    return { jours: jours, parMuscle: parMuscle, nonClasses: nonClasses };
  }

  // Heure d'enregistrement d'une seance. L'id d'une seance = Date.now() au moment du bouton « Terminer » (fin de seance), en
  // millisecondes UTC ; l'affichage la convertit en heure locale de l'appareil. Elle n'est retenue que si l'id est un horodatage
  // plausible ET que son jour (local ou UTC, car la date de seance est ecrite en UTC) = la date de la seance. Sinon : heure inconnue
  // (ex. id refait lors d'un import ou d'une reparation), jamais une heure fabriquee (pas de « minuit » fictif).
  var HORODATAGE_MIN = Date.UTC(2020, 0, 1);
  function heureSeance(s, maintenantMs) {
    var brut = s ? s.id : null;
    var id = typeof brut === "number" ? brut : (typeof brut === "string" && /^\d{12,14}$/.test(brut) ? Number(brut) : NaN);
    if (!isFinite(id) || id < HORODATAGE_MIN || (isFinite(maintenantMs) && id > maintenantMs + 3600000)) return { ms: null, fiable: false, raison: "id_non_horodatage" };
    var jour = s && s.date, x = new Date(id);
    if (!jour) return { ms: null, fiable: false, raison: "date_absente" };
    if (jour !== dateLocale(x) && jour !== x.toISOString().slice(0, 10)) return { ms: null, fiable: false, raison: "jour_different" };
    return { ms: id, fiable: true, raison: null };
  }

  // Derniere sollicitation de chaque groupe musculaire (principal OU secondaire), avec l'heure reelle quand elle est fiable.
  // Information DESCRIPTIVE uniquement : aucune conclusion « recupere / insuffisant » n'est produite (conclusion: null).
  // Un exercice non classe n'est rattache a aucun groupe : il est liste a part (« classification a definir ») et ne modifie aucun autre groupe.
  // options.exercices (facultatif) : ne garder que les groupes sollicites par ces exercices (ex. les exercices de la seance qui demarre).
  function dernieresSollicitations(seancesNorm, maintenantMs, options) {
    options = options || {};
    var maintenant = isFinite(maintenantMs) ? maintenantMs : Date.now(), aujourdhui = dateLocale(new Date(maintenant));
    var groupes = {}, nonClasses = {};
    seancesNorm.forEach(function (s) {
      if (!s.date || s.date > aujourdhui) return;
      var h = heureSeance(s, maintenant); if (h.fiable && h.ms > maintenant) return;
      var parMuscle = {};
      s.exercices.forEach(function (e) {
        var n = e.series.filter(function (st) { return st.valide; }).length; if (!n) return;
        var c = classerExercice(e.nom, options);
        if (!c.principal) { nonClasses[e.nom] = { nom: e.nom, derniereDate: s.date, series: n }; return; }
        [[c.principal, "principal"]].concat(c.secondaires.map(function (m) { return [m, "secondaire"]; })).forEach(function (mr) {
          var x = parMuscle[mr[0]] = parMuscle[mr[0]] || { exercices: [], principal: false };
          x.exercices.push({ nom: e.nom, role: mr[1], series: n }); if (mr[1] === "principal") x.principal = true;
        });
      });
      Object.keys(parMuscle).forEach(function (m) {
        var evt = { date: s.date, heureMs: h.ms, heureFiable: h.fiable, raisonHeure: h.raison, seanceId: s.id, routine: s.routine, exercices: parMuscle[m].exercices,
          role: parMuscle[m].principal ? "principal" : "secondaire" };
        var g = groupes[m] = groupes[m] || { muscle: m, derniere: null, dernierePrincipale: null };
        g.derniere = evt; if (evt.role === "principal") g.dernierePrincipale = evt;   // seances deja triees : la derniere ecrase
      });
    });
    var ecart = function (evt) { if (!evt) return null; return { heures: evt.heureFiable ? Math.floor((maintenant - evt.heureMs) / 3600000) : null,
      minutes: evt.heureFiable ? Math.floor((maintenant - evt.heureMs) / 60000) : null, jours: joursEntre(evt.date, aujourdhui) }; };
    var filtre = null;
    if (Array.isArray(options.exercices)) { filtre = {}; options.exercices.forEach(function (nom) { var c = classerExercice(nom, options);
      if (c.principal) [c.principal].concat(c.secondaires).forEach(function (m) { filtre[m] = true; }); }); }
    var out = {};
    GROUPES.forEach(function (m) {
      if (filtre && !filtre[m]) return;
      var g = groupes[m];
      out[m] = { muscle: m, derniere: g ? g.derniere : null, ecoule: g ? ecart(g.derniere) : null,
        dernierePrincipale: g ? g.dernierePrincipale : null, ecoulePrincipale: g ? ecart(g.dernierePrincipale) : null, conclusion: null };
    });
    var inconnusSeance = Array.isArray(options.exercices) ? options.exercices.filter(function (nom) { return !classerExercice(nom, options).principal; }) : [];
    return { maintenant: maintenant, aujourdhui: aujourdhui, groupes: out, nonClasses: Object.keys(nonClasses).map(function (k) { return nonClasses[k]; }),
      exercicesAClasser: inconnusSeance, conclusion: null };
  }

  // ═══════════════════════ 5 bis. VOLUME ET PERFORMANCES PAR MUSCLE (etape 3, lecture seule) ═══════════════════════
  // Trois fonctions de CONSTAT : aucune ne modifie les donnees, les routines ou le programme, aucune ne produit d'action
  // (actions: [], adaptationAutomatique: false). Seuils : REGLES (R-V, R-P, R-D de la specification de l'etape 3).
  //   serie effectuee  : enregistree, non marquee « non faite » (done:false), reps > 0 (ou duree > 0). Comptee meme si sa charge
  //                      est suspecte : elle a ete faite. -> VOLUME
  //   serie analysable : serie valide non suspecte (filtrerSuspectes). -> PERFORMANCE (via analyseExercice)
  //   direct / indirect: muscle principal / muscle secondaire de l'exercice. Deux compteurs separes, jamais additionnes, sans coefficient.
  function ajouterJours(d, n) { var p = d.split("-").map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10); }
  // Date de fin de fenetre (J) : options.fin, sinon options.maintenant, sinon la date du jour (meme lecture d'horloge que analyser()).
  function dateFin(options) { return options && options.fin !== undefined ? dateLocale(options.fin) : options && options.maintenant !== undefined ? dateLocale(options.maintenant) : jourParDefaut(); }
  function serieEffectuee(st) { return !!st && st.fait !== false && st.reps !== null && st.reps > 0; }
  function datesSeances(seancesNorm, au) {
    var d = {}; seancesNorm.forEach(function (s) { if (s.date && s.date <= au && s.exercices.some(function (e) { return e.series.some(serieEffectuee); })) d[s.date] = true; });
    return Object.keys(d).sort();
  }
  // Pauses dans [du ; au] : ecart >= PAUSE_JOURS entre deux seances (jours sans seance entre les deux), pause en cours jusqu'a « au »,
  // et jours avant la toute premiere seance. Semaines actives = (jours de la fenetre - jours de pause) / 7.
  function fenetre(dates, du, au) {
    var jours = joursEntre(du, au) + 1, pauses = [];
    var ajoute = function (a, b, type) { // jours a..b inclus, coupes a la fenetre
      if (b < du || a > au) return; var x = a < du ? du : a, y = b > au ? au : b; var n = joursEntre(x, y) + 1; if (n > 0) pauses.push({ du: x, au: y, jours: n, type: type }); };
    if (!dates.length) ajoute(du, au, "aucune_seance");
    else {
      if (dates[0] > du) ajoute(du, ajouterJours(dates[0], -1), "avant_historique");
      for (var i = 1; i < dates.length; i++) if (joursEntre(dates[i - 1], dates[i]) >= REGLES.PAUSE_JOURS) ajoute(ajouterJours(dates[i - 1], 1), ajouterJours(dates[i], -1), "pause");
      var der = dates[dates.length - 1]; if (joursEntre(der, au) >= REGLES.PAUSE_JOURS) ajoute(ajouterJours(der, 1), au, "pause_en_cours");
    }
    var jp = pauses.reduce(function (a, p) { return a + p.jours; }, 0);
    return { du: du, au: au, jours: jours, pauses: pauses, joursPause: jp, joursActifs: jours - jp, semainesCalendaires: round1(jours / 7), semainesActives: round1((jours - jp) / 7),
      suffisante: (jours - jp) / 7 >= REGLES.SEMAINES_ACTIVES_MIN };
  }
  function parSemaine(n, semaines) { return semaines > 0 ? round1(n / semaines) : null; }

  // Comptage brut des series effectuees par muscle sur [du ; au].
  function compterVolume(seancesNorm, du, au, options) {
    var muscles = {}, nonClasses = {};
    var role = function (m, r) { var x = muscles[m] = muscles[m] || { direct: { series: 0, jours: {}, exercices: {}, rirSaisi: 0, efficaces: 0 }, indirect: { series: 0, jours: {}, exercices: {} } }; return x[r]; };
    seancesNorm.forEach(function (s) {
      if (!s.date || s.date < du || s.date > au) return;
      s.exercices.forEach(function (e) {
        var faites = e.series.filter(serieEffectuee); if (!faites.length) return;
        var c = classerExercice(e.nom, options);
        if (!c.principal) { nonClasses[e.nom] = (nonClasses[e.nom] || 0) + faites.length; return; }
        var d = role(c.principal, "direct"); d.series += faites.length; d.jours[s.date] = true; d.exercices[e.nom] = (d.exercices[e.nom] || 0) + faites.length;
        faites.forEach(function (st) { if (st.statutRir === "saisi") { d.rirSaisi++; if (st.rir !== null && st.rir <= REGLES.EFFICACE_RIR_MAX) d.efficaces++; } });
        c.secondaires.forEach(function (m) { var x = role(m, "indirect"); x.series += faites.length; x.jours[s.date] = true; x.exercices[e.nom] = (x.exercices[e.nom] || 0) + faites.length; });
      });
    });
    return { muscles: muscles, nonClasses: nonClasses };
  }
  var listeExercices = function (o) { return Object.keys(o).sort().map(function (n) { return { nom: n, series: o[n] }; }); };

  // VOLUME PAR MUSCLE sur 28 jours glissants (R-V1 a R-V6).
  // options : { fin (date du jour, defaut maintenant), jours (defaut 28), normaliserNom, classements }
  function volumeMuscles(seancesNorm, options) {
    options = options || {}; seancesNorm = seancesNorm || [];
    var n = int(options.jours) || REGLES.FENETRE_JOURS, au = dateFin(options), du = ajouterJours(au, -(n - 1));
    var auAvant = ajouterJours(du, -1), duAvant = ajouterJours(auAvant, -(n - 1));
    var dates = datesSeances(seancesNorm, au), fen = fenetre(dates, du, au), fenAvant = fenetre(dates.filter(function (d) { return d <= auAvant; }), duAvant, auAvant);
    var cour = compterVolume(seancesNorm, du, au, options), avant = compterVolume(seancesNorm, duAvant, auAvant, options);
    var resumeRole = function (r) {
      var nj = r ? Object.keys(r.jours).length : 0, ns = r ? r.series : 0;
      return { series: ns, parSemaineCalendaire: parSemaine(ns, n / 7), parSemaineActive: parSemaine(ns, fen.joursActifs / 7),
        jours: nj, frequenceCalendaire: parSemaine(nj, n / 7), frequenceActive: parSemaine(nj, fen.joursActifs / 7), exercices: r ? listeExercices(r.exercices) : [] };
    };
    var muscles = {};
    GROUPES.forEach(function (m) {
      var c = cour.muscles[m] || null, a = avant.muscles[m] || null, d = c ? c.direct : null;
      var direct = resumeRole(d), indirect = resumeRole(c ? c.indirect : null);
      // R-V6 : series efficaces seulement si les RIR sont reellement saisis (>= 50 % et >= 8 series).
      var saisis = d ? d.rirSaisi : 0, mesurable = direct.series > 0 && saisis >= REGLES.EFFICACE_MIN_SERIES && saisis / direct.series >= REGLES.EFFICACE_PART_SAISIE;
      var efficaces = { statut: mesurable ? "mesure" : "non_mesurable", raison: mesurable ? null : "rir_non_saisis", valeur: mesurable ? d.efficaces : null,
        seriesRirSaisi: saisis, series: direct.series, partRirSaisi: direct.series ? round1(saisis / direct.series * 100) : null };
      // R-V4 : evolution du volume direct contre les 28 jours precedents.
      var evolution;
      var exAvant = a ? Object.keys(a.direct.exercices).sort() : [], exApres = d ? Object.keys(d.exercices).sort() : [];
      if (!fen.suffisante || !fenAvant.suffisante) evolution = { statut: "non_calculable", raison: "semaines_actives_insuffisantes", avant: null, apres: null };
      else {
        var av = parSemaine(a ? a.direct.series : 0, fenAvant.joursActifs / 7), ap = direct.parSemaineActive, ecart = round1(ap - av), pct = av > 0 ? round1((ap - av) / av * 100) : null;
        var signale = Math.abs(ap - av) >= REGLES.VOLUME_EVOLUTION_SERIES && (av === 0 ? ap > 0 : Math.abs(ap - av) / av >= REGLES.VOLUME_EVOLUTION_PCT);
        var programme = exAvant.join("|") !== exApres.join("|");
        evolution = { statut: !signale ? "non_signale" : programme ? "volume_modifie_par_le_programme" : ap > av ? "hausse" : "baisse",
          avant: av, apres: ap, ecart: ecart, ecartPct: pct,
          exercicesAjoutes: exApres.filter(function (x) { return exAvant.indexOf(x) === -1; }), exercicesRetires: exAvant.filter(function (x) { return exApres.indexOf(x) === -1; }) };
      }
      muscles[m] = { muscle: m, statut: !fen.suffisante ? "donnees_insuffisantes" : direct.series || indirect.series ? "ok" : "aucune_serie",
        direct: direct, indirect: indirect, efficaces: efficaces, evolution: evolution };
    });
    return { periode: { du: du, au: au, jours: n }, fenetre: fen, precedente: { du: duAvant, au: auAvant, semainesActives: fenAvant.semainesActives, pauses: fenAvant.pauses },
      statut: fen.suffisante ? "ok" : "donnees_insuffisantes", muscles: muscles,
      nonClasses: Object.keys(cour.nonClasses).sort().map(function (k) { return { nom: k, series: cour.nonClasses[k], classification: "a_definir" }; }),
      actions: [], adaptationAutomatique: false };
  }

  // COMPARAISONS de toutes les seances d'exercices dans [du ; au], avec analyseExercice (R-P1) et le classement de la specification :
  //   fiables : "progression" | "stable" | "regression" ;
  //   non interpretees : "premiere" | "charge_suspecte" (R-P2) | "non_comparable" | "retour_pause" (R-P4) | "seance_incomplete" (R-P3).
  var NON_INTERPRETEES = Object.freeze(["premiere", "charge_suspecte", "non_comparable", "retour_pause", "seance_incomplete"]);
  var FIABLES = Object.freeze(["progression", "stable", "regression"]);
  function comparaisonsPeriode(seancesNorm, du, au, options) {
    var seances = seancesNorm.filter(function (s) { return s.date && s.date <= au; });
    var dates = datesSeances(seances, au), pauses = [];
    for (var i = 1; i < dates.length; i++) if (joursEntre(dates[i - 1], dates[i]) >= REGLES.PAUSE_JOURS) pauses.push([dates[i - 1], dates[i]]);
    var noms = []; seances.forEach(function (s) { s.exercices.forEach(function (e) { if (noms.indexOf(e.nom) === -1) noms.push(e.nom); }); });
    var out = [], parExercice = {};
    noms.forEach(function (nom) {
      var c = classerExercice(nom, options), hist = historiqueExercice(seances, nom);
      parExercice[nom] = { nom: nom, muscle: c.principal, secondaires: c.secondaires, historique: hist };
      hist.forEach(function (h, i) {
        if (h.date < du || h.date > au) return;
        var aSerie = h.series.some(function (st) { return st.valide || st.suspecte; }); if (!aSerie) return; // rien d'enregistre a analyser
        var a = analyseExercice(hist.slice(0, i + 1), { fourchette: h.fourchette }), b = a.bilan || {};
        var raisons = b.comparaison ? b.comparaison.raisons : [], prec = b.precedente ? b.precedente.date : null, res;
        if (a.performance === "premiere") res = "premiere";
        else if (raisons.some(function (r) { return r.code === "charge_suspecte"; })) res = "charge_suspecte";
        else if (a.performance === "non_comparable") res = "non_comparable";
        else if (prec && pauses.some(function (p) { return p[0] >= prec && p[1] <= h.date; })) res = "retour_pause";
        else res = a.performance;
        out.push({ exercice: nom, muscle: c.principal, date: h.date, precedente: prec, resultat: res, fiable: FIABLES.indexOf(res) !== -1, mode: b.mode || modeMesure(h.fourchette),
          raisons: raisons, incomplete: b.incomplete || null, jour: b.jour || null, avant: b.precedente || null });
      });
    });
    out.sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : x.exercice < y.exercice ? -1 : 1; });
    return { comparaisons: out, exercices: parExercice, dates: dates };
  }
  function compte(cs) {
    var o = { fiables: 0, progression: 0, stable: 0, regression: 0, nonInterpretees: 0, total: cs.length, detailNonInterpretees: {} };
    NON_INTERPRETEES.forEach(function (k) { o.detailNonInterpretees[k] = 0; });
    cs.forEach(function (c) { if (c.fiable) { o.fiables++; o[c.resultat]++; } else { o.nonInterpretees++; o.detailNonInterpretees[c.resultat] = (o.detailNonInterpretees[c.resultat] || 0) + 1; } });
    return o;
  }
  function distinctes(cs, k) { var d = {}; cs.forEach(function (c) { d[c[k]] = true; }); return Object.keys(d).sort(); }
  function resumeComparaison(c) { return { exercice: c.exercice, date: c.date, precedente: c.precedente, resultat: c.resultat }; }

  // Ampleur d'un exercice sur la fenetre (R-P5), dans son dernier bloc comparable.
  function ampleurExercice(hist, du) {
    var bloc = blocComparable(plageDeLaDerniere(hist)).seances.filter(function (h) { return h.date >= du; });
    if (bloc.length < 2) return { statut: "insuffisant", seances: bloc.length };
    var f = bloc[bloc.length - 1].fourchette, mode = modeMesure(f), ms = bloc.map(function (h) { return mesuresSeance(seriesNorm(h.series)); });
    var p = ms[0], d = ms[ms.length - 1], o = { statut: "ok", mode: mode, du: bloc[0].date, au: bloc[bloc.length - 1].date, seances: bloc.length };
    if (mode === "force") {
      o.forceFiable = ms.every(function (m) { return m.forceFiable; });
      o.forceDebut = round1(p.forcePrecise); o.forceFin = round1(d.forcePrecise);
      o.variationPct = o.forceFiable && p.forcePrecise > 0 ? round1((d.forcePrecise - p.forcePrecise) / p.forcePrecise * 100) : null; // jamais de % si la force n'est pas fiable
      return o;
    }
    if (mode !== "reps") return { statut: "non_applicable", mode: mode, seances: bloc.length };
    // Mode repetitions : aucun % de force ni de tonnage. Reps a charge egale + montees de charge.
    var montees = []; for (var i = 1; i < ms.length; i++) if (ms[i].chargeMax > ms[i - 1].chargeMax) montees.push({ date: bloc[i].date, avant: ms[i - 1].chargeMax, apres: ms[i].chargeMax });
    var k = 0; while (k < ms.length - 1 && ms[k].chargeMax !== d.chargeMax) k++;
    o.chargeDebut = p.chargeMax; o.chargeFin = d.chargeMax; o.monteesDeCharge = montees;
    if (uniteEntree(bloc[bloc.length - 1]) === "conventionnelle") o.chargeConventionnelle = true; // charge = valeur conventionnelle, pas des kg
    o.repsAChargeEgale = k < ms.length - 1 ? { charge: d.chargeMax, depuis: bloc[k].date, avant: ms[k].repsAChargeMax, apres: d.repsAChargeMax, ecart: d.repsAChargeMax - ms[k].repsAChargeMax } : null;
    return o;
  }

  // Performance d'un groupe a partir de ses comparaisons (R-P6 a R-P8).
  function evaluerMuscle(cs, fen, blocs) {
    var n = compte(cs), fiables = cs.filter(function (c) { return c.fiable; }), seances = distinctes(fiables, "date");
    var exercicesFiables = distinctes(fiables, "exercice"), blocMax = blocs.reduce(function (m, b) { return Math.max(m, b); }, 0);
    var conditions = { fiables: n.fiables, seances: seances.length, blocMax: blocMax, semainesActives: fen.semainesActives,
      minimum: { fiables: n.fiables >= REGLES.PERF_MIN_FIABLES, seances: seances.length >= REGLES.PERF_MIN_SEANCES, bloc: blocMax >= REGLES.PERF_MIN_BLOC, fenetre: fen.suffisante } };
    var ok = conditions.minimum.fiables && conditions.minimum.seances && conditions.minimum.bloc && conditions.minimum.fenetre;
    if (!ok) return { statut: "donnees_insuffisantes", tendance: null, confiance: null, compte: n, conditions: conditions,
      raison: n.detailNonInterpretees.charge_suspecte > 0 && n.fiables < REGLES.PERF_MIN_FIABLES ? "charge_non_fiable" : !fen.suffisante ? "semaines_actives_insuffisantes" : "minimum_non_atteint" };
    var P = n.progression, B = n.regression, F = n.fiables, seancesB = distinctes(fiables.filter(function (c) { return c.resultat === "regression"; }), "date").length;
    var tendance = P / F >= REGLES.TENDANCE_HAUSSE_PCT && B / F <= REGLES.TENDANCE_HAUSSE_BAISSE_MAX ? "hausse"
      : B >= REGLES.TENDANCE_BAISSE_MIN && seancesB >= 2 && B >= P ? "baisse"
      : B === 0 && P / F < REGLES.TENDANCE_HAUSSE_PCT ? "stable" : "mixte";
    var partNI = n.total ? n.nonInterpretees / n.total : 0;
    var haute = F >= REGLES.CONFIANCE_FIABLES && exercicesFiables.length >= REGLES.CONFIANCE_EXERCICES && seances.length >= REGLES.CONFIANCE_SEANCES
      && fen.semainesActives >= REGLES.CONFIANCE_SEMAINES && partNI <= REGLES.CONFIANCE_NON_INTERPRETEES_MAX;
    conditions.haute = { fiables: F >= REGLES.CONFIANCE_FIABLES, exercices: exercicesFiables.length >= REGLES.CONFIANCE_EXERCICES, seances: seances.length >= REGLES.CONFIANCE_SEANCES,
      semainesActives: fen.semainesActives >= REGLES.CONFIANCE_SEMAINES, nonInterpretees: partNI <= REGLES.CONFIANCE_NON_INTERPRETEES_MAX };
    return { statut: "ok", tendance: tendance, confiance: haute ? "haute" : "moyenne", compte: n, conditions: conditions, raison: null,
      partPct: { progression: round1(P / F * 100), stable: round1(n.stable / F * 100), regression: round1(B / F * 100), nonInterpretees: round1(partNI * 100) } };
  }

  // PERFORMANCES PAR MUSCLE sur 28 jours (R-P1 a R-P8). Seuls les exercices dont le muscle est le PRINCIPAL comptent.
  // Chaque resultat liste les comparaisons qui le justifient (exercice, date, resultat) et son niveau de confiance.
  function performanceMuscles(seancesNorm, options) {
    options = options || {}; seancesNorm = seancesNorm || [];
    var n = int(options.jours) || REGLES.FENETRE_JOURS, au = dateFin(options), du = ajouterJours(au, -(n - 1));
    var cp = comparaisonsPeriode(seancesNorm, du, au, options), fen = fenetre(cp.dates, du, au);
    var vol = compterVolume(seancesNorm, du, au, options), muscles = {};
    GROUPES.forEach(function (m) {
      var cs = cp.comparaisons.filter(function (c) { return c.muscle === m; });
      var exos = Object.keys(cp.exercices).filter(function (k) { return cp.exercices[k].muscle === m && cs.some(function (c) { return c.exercice === k; }); }).sort();
      if (!cs.length) {
        var v = vol.muscles[m];
        muscles[m] = { muscle: m, statut: v && v.indirect.series > 0 ? "secondaire_seulement" : "aucune_donnee", tendance: null, confiance: null, comparaisons: [], exercices: [],
          raison: v && v.indirect.series > 0 ? "sollicite_seulement_en_secondaire" : "aucune_serie" };
        return;
      }
      var blocs = exos.map(function (k) { return blocComparable(plageDeLaDerniere(cp.exercices[k].historique)).seances.length; });
      var ev = evaluerMuscle(cs, fen, blocs);
      muscles[m] = { muscle: m, statut: ev.statut, tendance: ev.tendance, confiance: ev.confiance, raison: ev.raison, compte: ev.compte, partPct: ev.partPct || null, conditions: ev.conditions,
        exercices: exos.map(function (k, i) { var ce = cs.filter(function (c) { return c.exercice === k; });
          return { nom: k, comparaisons: ce.length, fiables: ce.filter(function (c) { return c.fiable; }).length, blocSeances: blocs[i], ampleur: ampleurExercice(cp.exercices[k].historique, du) }; }),
        comparaisons: cs.map(resumeComparaison) };
    });
    var nonClasses = Object.keys(cp.exercices).filter(function (k) { return !cp.exercices[k].muscle && cp.comparaisons.some(function (c) { return c.exercice === k; }); }).sort();
    return { periode: { du: du, au: au, jours: n }, fenetre: fen, muscles: muscles, nonClasses: nonClasses, actions: [], adaptationAutomatique: false };
  }

  // BILAN D'ENTRAINEMENT sur 14 jours (R-D1 a R-D5) : CONSTATS seulement, jamais de decision ni d'action.
  // Chaque constat : { type, muscles, periode, comparaisons:[{exercice, date, precedente, resultat}], confiance, raisons }.
  function bilanEntrainement(seancesNorm, options) {
    options = options || {}; seancesNorm = seancesNorm || [];
    var n = int(options.jours) || REGLES.FENETRE_COURTE_JOURS, au = dateFin(options), du = ajouterJours(au, -(n - 1)), periode = { du: du, au: au, jours: n };
    var cp = comparaisonsPeriode(seancesNorm, du, au, options), cs = cp.comparaisons.filter(function (c) { return c.muscle; });
    var fiables = cs.filter(function (c) { return c.fiable; }), baisses = fiables.filter(function (c) { return c.resultat === "regression"; });
    var tot = compte(cs), constats = [], perf = null;
    var perfMuscles = function () { return perf = perf || performanceMuscles(seancesNorm, { fin: au, normaliserNom: options.normaliserNom, classements: options.classements }); };
    var musclesB = distinctes(baisses, "muscle"), seancesB = distinctes(baisses, "date"), retours = cs.filter(function (c) { return c.resultat === "retour_pause"; }).length;
    var partB = fiables.length ? baisses.length / fiables.length : 0;
    // R-D1 : baisse generale.
    if (fiables.length >= REGLES.GENERALE_FIABLES && partB >= REGLES.GENERALE_BAISSE_PCT && musclesB.length >= REGLES.GENERALE_MUSCLES && seancesB.length >= REGLES.GENERALE_SEANCES) {
      constats.push({ type: "baisse_generale", muscles: musclesB, periode: periode, comparaisons: fiables.map(resumeComparaison),
        confiance: fiables.length >= REGLES.GENERALE_HAUTE_FIABLES && retours === 0 ? "haute" : "moyenne",
        raisons: [{ code: "baisses", valeur: baisses.length, sur: fiables.length, pct: round1(partB * 100) }, { code: "muscles", valeur: musclesB.length }, { code: "seances", valeur: seancesB.length }, { code: "retours_de_pause", valeur: retours }] });
    } else {
      var couverts = {};
      GROUPES.forEach(function (m) {
        var fm = fiables.filter(function (c) { return c.muscle === m; }), bm = fm.filter(function (c) { return c.resultat === "regression"; });
        if (bm.length < REGLES.LOCALE_BAISSES || distinctes(bm, "date").length < 2 || bm.length < fm.filter(function (c) { return c.resultat === "progression"; }).length) return;
        var autres = fiables.filter(function (c) { return c.muscle !== m; }), bAutres = autres.filter(function (c) { return c.resultat === "regression"; }).length;
        var partAutres = autres.length ? bAutres / autres.length : 0;
        bm.forEach(function (c) { couverts[c.exercice + "|" + c.date] = true; });
        var raisons = [{ code: "baisses_muscle", valeur: bm.length, sur: fm.length, seances: distinctes(bm, "date").length }, { code: "baisses_autres_muscles", valeur: bAutres, sur: autres.length, pct: round1(partAutres * 100) }];
        // R-D2 : baisse localisee ; R-D3 : baisse etendue a surveiller (les autres muscles baissent aussi, sans atteindre R-D1).
        if (partAutres < REGLES.LOCALE_AUTRES_MAX) { var pm = perfMuscles().muscles[m];
          constats.push({ type: "baisse_localisee", muscles: [m], periode: periode, comparaisons: fm.map(resumeComparaison), confiance: pm && pm.confiance ? pm.confiance : "basse", raisons: raisons }); }
        else constats.push({ type: "baisse_etendue_a_surveiller", muscles: [m], periode: periode, comparaisons: fiables.map(resumeComparaison), confiance: "basse", raisons: raisons });
      });
      // R-D4 : seance isolee (>= 2 baisses, aucune autre baisse sur ces exercices dans la periode).
      seancesB.forEach(function (d) {
        var bd = baisses.filter(function (c) { return c.date === d && !couverts[c.exercice + "|" + c.date]; }); if (bd.length < REGLES.ISOLEE_BAISSES) return;
        var exos = distinctes(bd, "exercice");
        if (baisses.some(function (c) { return c.date !== d && exos.indexOf(c.exercice) !== -1; })) return;
        constats.push({ type: "seance_isolee", muscles: distinctes(bd, "muscle"), periode: { du: d, au: d, jours: 1 }, comparaisons: bd.map(resumeComparaison), confiance: "basse",
          raisons: [{ code: "baisses_seance", valeur: bd.length }, { code: "aucune_autre_baisse_sur_ces_exercices" }] });
      });
    }
    // R-D5 : rien a signaler.
    if (!constats.length) constats.push({ type: "rien_a_signaler", muscles: [], periode: periode, comparaisons: [], confiance: null,
      raisons: [{ code: "baisses", valeur: baisses.length, sur: fiables.length }] });
    return { periode: periode, compte: tot, comparaisons: cs.map(resumeComparaison), constats: constats, actions: [], adaptationAutomatique: false };
  }

  // Priorites : muscles suivis non travailles depuis plus de 7 jours (regle V1), du plus ancien au plus recent ; jamais travaille = en tete.
  function priorites(recup, options) {
    var suivis = (options && options.musclesSuivis) || GROUPES_SUIVIS_V1;
    return suivis.map(function (m) { var r = recup[m]; return { muscle: m, jours: r ? r.jours : null, derniereDate: r ? r.derniereDate : null }; })
      .filter(function (x) { return x.jours === null || x.jours > REGLES.JOURS_SANS_MUSCLE; })
      .sort(function (a, b) { return (b.jours === null ? Infinity : b.jours) - (a.jours === null ? Infinity : a.jours); })
      .map(function (x) { x.raison = x.jours === null ? "jamais_travaille" : "plus_de_7_jours"; return x; });
  }

  // Morphologie : aucune donnee aujourd'hui. Le moteur ne devine rien ; il indique ce qui manque.
  var CHAMPS_MORPHO = Object.freeze(["taille", "poids", "age", "longueurBras", "longueurFemur", "limitationsArticulaires"]);
  function morphologie(profil) {
    var fournis = profil && typeof profil === "object" ? CHAMPS_MORPHO.filter(function (k) { return profil[k] !== undefined && profil[k] !== null && profil[k] !== ""; }) : [];
    return { disponible: fournis.length > 0, champsFournis: fournis, champsManquants: CHAMPS_MORPHO.filter(function (k) { return fournis.indexOf(k) === -1; }), regles: [] };
  }

  // ═══════════════════════ 5 bis. PROPOSITIONS D'ADAPTATION (0.18.0) ═══════════════════════
  // Transforme les constats deja calcules (analyseExercice, volumeMuscles, performanceMuscles, scoreFatigue) en PROPOSITIONS
  // concretes sur le programme. Regles de securite :
  //   - le moteur ne modifie jamais rien : il renvoie des objets « proposee » ; seule l'appli, apres « Accepter », appelle
  //     appliquerProposition() qui renvoie un NOUVEAU programme (l'ancien n'est jamais modifie) ;
  //   - aucune donnee inventee : RIR non saisi = non utilise ; fatigue non renseignee, partielle ou ancienne = non utilisee
  //     (jamais lue comme une mauvaise recuperation) ; volume ou performance insuffisants = aucune proposition qui en depend ;
  //   - chaque proposition donne sa raison en une phrase et les mesures qui la justifient (dates, chiffres, periode).
  function chiffre(n) { return String(round1(n)).replace(".", ","); }
  function incrementPour(charge) { return charge >= REGLES.SEUIL_CHARGE_LOURDE ? REGLES.INCREMENT_LOURD : REGLES.INCREMENT_LEGER; }
  function arrondiCharge(x, inc, sens) { var k = x / inc; k = sens < 0 ? Math.floor(k + 1e-9) : Math.round(k); return Math.round(k * inc * 100) / 100; }
  function dateCourte(d) { return d && d.length >= 10 ? d.slice(8, 10) + "/" + d.slice(5, 7) : d || "?"; }

  // Questionnaire de fatigue pris en compte seulement s'il est COMPLET et rempli dans les 7 derniers jours (chaque critere date).
  function fatiguePourAdaptation(fiche, aujourdhui) {
    var sc = scoreFatigue(fiche);
    var base = { utilisable: false, score: sc.score, max: sc.max, niveau: sc.niveau, repondus: sc.repondus, total: sc.total };
    if (sc.statut === "non_renseigne") { base.raison = "non_renseigne"; return base; }
    if (sc.statut !== "complet") { base.raison = "partiel"; return base; }
    var marques = fiche && fiche._repondu && typeof fiche._repondu === "object" ? fiche._repondu : {};
    var recent = FATIGUE_CRITERES.every(function (c) { var d = marques[c.cle]; return typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) && joursEntre(d.slice(0, 10), aujourdhui) >= 0 && joursEntre(d.slice(0, 10), aujourdhui) < REGLES.ADAPT_FATIGUE_JOURS; });
    if (!recent) { base.raison = "ancien_ou_non_date"; return base; }
    base.utilisable = true; base.raison = null; base.elevee = sc.niveau === "eleve" || sc.niveau === "tres_eleve";
    return base;
  }

  // Etat d'un exercice dans la plage de sa routine. Comparaisons = analyseExercice (meme definition que Fin de seance et Progres).
  function etatExerciceProgramme(hist, fourchette, nom, aujourdhui) {
    var f = enFourchette(fourchette), h = historiqueMemePlage(hist, f).filter(aSeriesValides);
    if (!h.length) return { etat: "aucune_seance", fourchette: f };
    var der = h[h.length - 1], age = der.date ? joursEntre(der.date, aujourdhui) : null;
    var o = { fourchette: f, mode: modeMesure(f), derniereDate: der.date, ageJours: age, seances: h.length, depuis: h[0].date,
      derniere: mesuresSeance(seriesNorm(der.series)), conventionnelle: uniteEntree(der) === "conventionnelle", comparaisons: [] };
    if (age === null || age > REGLES.ADAPT_RECENT_JOURS) { o.etat = "pas_recent"; return o; }
    var a = analyseExercice(h, { fourchette: f, exercice: nom }); o.diagnostic = a.diagnostic; o.analyse = a.performance;
    // Les N dernieres comparaisons FIABLES, sans franchir une rupture (non comparable, premiere) ni une interruption de plus de 28 jours.
    for (var i = h.length - 1; i > 0 && o.comparaisons.length < REGLES.ADAPT_STAGNATION_COMPARAISONS; i--) {
      if (h[i].date && h[i - 1].date && joursEntre(h[i - 1].date, h[i].date) > REGLES.INTERRUPTION_ALERTE_JOURS) break;
      var p = i === h.length - 1 ? a.performance : analyseExercice(h.slice(0, i + 1), { fourchette: f, exercice: nom }).performance;
      if (p === "seance_incomplete") continue; // R-P3 : ni progression ni baisse, on regarde la precedente
      if (FIABLES.indexOf(p) === -1) break;
      o.comparaisons.unshift({ date: h[i].date, precedente: h[i - 1].date, resultat: p });
    }
    var al = a.alerte;
    if (al && al.code === "regression") o.etat = "regression";
    else if (al && al.code === "plafond") o.etat = "plafond";
    else if (al && al.code === "progression_trop_rapide") o.etat = "progression_rapide";
    else if (o.comparaisons.length < REGLES.ADAPT_STAGNATION_COMPARAISONS) o.etat = "donnees_insuffisantes";
    // Stagnation = uniquement des comparaisons « stable ». Des baisses sans baisse persistante (seuil V1 non atteint) : « baisse a
    // confirmer », sans proposition (jamais « une serie de plus » sur une performance qui baisse).
    else o.etat = o.comparaisons.some(function (c) { return c.resultat === "progression"; }) ? "progression"
      : o.comparaisons.some(function (c) { return c.resultat === "regression"; }) ? "baisse_a_confirmer" : "stagnation";
    return o;
  }

  // Etat de chaque muscle (constat, sans proposition) : performance (28 j), volume direct et indirect, frequence.
  function etatMuscle(m, perf, vol) {
    var p = perf.muscles[m], v = vol.muscles[m];
    var o = { muscle: m, libelle: libelleGroupe(m), directParSemaine: v.direct.parSemaineActive, indirectParSemaine: v.indirect.parSemaineActive,
      frequence: v.direct.frequenceActive, seriesDirectes: v.direct.series, seriesIndirectes: v.indirect.series, confiance: p.confiance || null,
      seriesEfficaces: v.efficaces.statut === "mesure" ? v.efficaces.valeur : null };
    if (vol.statut !== "ok") { o.etat = "donnees_insuffisantes"; o.raison = "semaines_actives_insuffisantes"; return o; }
    if (p.statut === "aucune_donnee") { o.etat = "non_travaille"; o.raison = "aucune_serie"; return o; }
    if (p.statut === "secondaire_seulement") { o.etat = "secondaire_seulement"; o.raison = p.raison; return o; }
    if (p.statut !== "ok") { o.etat = "donnees_insuffisantes"; o.raison = p.raison; return o; }
    o.etat = { hausse: "progression", stable: "stagnation", baisse: "regression", mixte: "irregulier" }[p.tendance] || "donnees_insuffisantes";
    o.raison = null; o.compte = p.compte; return o;
  }

  // Occurrences de travail des exercices dans le programme, regroupees par exercice (nom normalise) ET plage de repetitions.
  function exercicesDuProgramme(routines, fnNom) {
    var groupes = {}, ordre = [];
    (Array.isArray(routines) ? routines : []).forEach(function (r) { ((r && r.exercises) || []).forEach(function (e, idx) {
      if (!e || estActivation(e) || !e.name) return;
      var nom = fnNom(e.name), f = lireFourchette(e.repsTarget || REGLES.FOURCHETTE_DEFAUT), k = nom + "|" + texteFourchette(f);
      if (!groupes[k]) { groupes[k] = { nom: nom, fourchette: f, occurrences: [] }; ordre.push(k); }
      groupes[k].occurrences.push({ routineId: r.id, routineNom: r.name || "", index: idx, nom: e.name, series: int(e.sets) || REGLES.SERIES_PREVUES_DEFAUT, repsTarget: e.repsTarget || "" });
    }); });
    return ordre.map(function (k) { return groupes[k]; });
  }

  // Nombre de seances faites avec un exercice APRES un instant (ISO) : heure reelle de fin si fiable, sinon le jour (meme jour = apres).
  // plage (facultatif, texte « 8-12 ») : ne compter que les seances ou l'exercice a ete fait dans CETTE fourchette. Le meme exercice peut
  // exister deux fois dans le programme (8-12 un jour, 15-20 un autre) : l'autre jour ne « consomme » pas la decision.
  function seancesApres(seancesBrutes, nom, fnNom, iso, plage) {
    var t = instantChoix(iso); if (!isFinite(t)) return 0; var jour = dateLocale(new Date(t)), n = 0;
    (seancesBrutes || []).forEach(function (s) {
      if (!s || !((s.exercises || []).some(function (e) { return e && !estActivation(e) && fnNom(e.name) === nom && (!plage || !e.repsTarget || texteFourchette(lireFourchette(e.repsTarget)) === plage) && (e.sets || []).some(function (st) { return normaliserSerie(st).valide; }); }))) return;
      var hs = heureSeance(s, NaN), d = dateSeance(s);
      if (hs.fiable ? hs.ms > t : (d && d >= jour)) n++;
    });
    return n;
  }

  function decisionsVides() { return { version: 1, decisions: {} }; }
  function lireDecisions(brut) { var o = decisionsVides(); if (brut && typeof brut === "object" && brut.decisions && typeof brut.decisions === "object") Object.keys(brut.decisions).forEach(function (k) { var d = brut.decisions[k]; if (d && (d.statut === "acceptee" || d.statut === "refusee")) o.decisions[k] = d; }); return o; }
  // Fourchette dans laquelle une decision acceptee s'essaie : null = toutes (remplacement, series), ou si elle n'est plus au programme.
  function plageDecision(d, groupes) {
    var a = d && d.apres, t = !a ? null : d.type === "charge" ? a.retablirFourchette || d.fourchette : d.type === "fourchette" || d.type === "fourchette_temporaire" ? a.fourchette : null; if (!t) return null;
    t = texteFourchette(lireFourchette(t));
    return (groupes || []).some(function (g) { return g.nom === d.exercice && texteFourchette(g.fourchette) === t; }) ? t : null;
  }
  // Une decision ne bloque pas la MEME proposition pour toujours : refusee ou annulee, elle peut revenir apres 3 nouvelles seances ;
  // acceptee, apres les 2 seances d'essai. Elle ne revient que si les seances la justifient encore (regles inchangees).
  function decisionEncoreValable(d, seancesBrutes, exercices, fnNom, plage) {
    if (!d) return false;
    var refus = d.statut === "refusee", iso = refus && d.annuleeLe ? d.annuleeLe : d.le;
    return exercices.some(function (x) { return seancesApres(seancesBrutes, x, fnNom, iso, refus ? null : plage) < (refus ? REGLES.ADAPT_SEANCES_APRES_REFUS : REGLES.ADAPT_SEANCES_APRES_ACCEPTATION); });
  }
  // Decision de l'utilisateur, gardee comme trace (la fiche recue n'est jamais modifiee). Si la meme proposition est decidee une
  // nouvelle fois, l'ancienne decision est gardee dans « precedentes ».
  function enregistrerDecision(brut, proposition, statut, le) {
    if (statut !== "acceptee" && statut !== "refusee") throw new Error("decision invalide : " + statut);
    if (!proposition || !proposition.id) throw new Error("proposition sans identifiant");
    var o = lireDecisions(brut), out = decisionsVides();
    Object.keys(o.decisions).forEach(function (k) { out.decisions[k] = o.decisions[k]; });
    out.decisions[proposition.id] = { statut: statut, le: le || null, type: proposition.type, exercice: proposition.cible ? proposition.cible.exercice : null,
      muscle: proposition.muscle || null, avant: proposition.avant, apres: proposition.apres };
    var anc = o.decisions[proposition.id];
    if (anc) { var a0 = {}; Object.keys(anc).forEach(function (k) { if (k !== "precedentes") a0[k] = anc[k]; }); out.decisions[proposition.id].precedentes = (Array.isArray(anc.precedentes) ? anc.precedentes : []).concat([a0]); }
    // Lot 3 : decision du coach global (coach-arbitre.js) : tout ce qu'il faut pour mesurer son effet et l'annuler.
    if (proposition.global) { var dg = out.decisions[proposition.id]; dg.global = true; dg.fourchette = proposition.cible ? proposition.cible.fourchette : null;
      ["titre", "raison", "muscleDonneur", "mesureAvant", "objectif", "changements", "reference", "empreinteApres"].forEach(function (k) { if (proposition[k] !== undefined) dg[k] = proposition[k]; }); }
    if (proposition.v4) { var dv = out.decisions[proposition.id]; dv.v4 = true; dv.titre = proposition.titre || null; dv.raison = proposition.raison || null; dv.fourchette = proposition.cible ? proposition.cible.fourchette : null; }
    return out;
  }

  function idProposition(type, exercice, f, avant, apres) { return [type, exercice, texteFourchette(f), JSON.stringify(avant), JSON.stringify(apres)].join("|"); }
  function nouvelleFourchette(f, mode) {
    var ecart = f.max - f.min; if (!(ecart >= 0)) return null;
    if (mode === "force") { var min = f.min - 2; return min >= 4 ? { min: min, max: f.max - 2 } : { min: f.min + 2, max: f.max + 2 }; }
    return { min: f.max, max: f.max + Math.max(ecart, 5) };
  }

  // 0.20.0 : REFERENCE INDIVIDUELLE de chaque muscle = les periodes de 28 jours de son propre historique ou il PROGRESSAIT
  // (tendance « hausse » fiable, meme calcul que performanceMuscles), avec son volume direct, indirect et sa frequence d'alors.
  // Fenetres terminees tous les 14 jours, sans chevauchement avec la fenetre actuelle, sur un an au plus. Aucun seuil universel.
  function referenceMuscles(seances, aujourdhui, options) {
    var dates = datesSeances(seances, aujourdhui), ref = {};
    GROUPES.forEach(function (m) { ref[m] = { periodes: [] }; });
    if (!dates.length) return ref;
    var opts = { normaliserNom: options.normaliserNom, classements: options.classements }, limite = ajouterJours(dates[0], REGLES.FENETRE_COURTE_JOURS - 1);
    for (var k = 0; k < REGLES.ADAPT_REF_FENETRES; k++) {
      var fin = ajouterJours(aujourdhui, -REGLES.FENETRE_JOURS - k * REGLES.ADAPT_REF_PAS_JOURS); if (fin < limite) break;
      opts.fin = fin; var pf = performanceMuscles(seances, opts), vl = volumeMuscles(seances, opts);
      if (vl.statut !== "ok") continue;
      GROUPES.forEach(function (m) { var p = pf.muscles[m], v = vl.muscles[m];
        if (p.statut === "ok" && p.tendance === "hausse") ref[m].periodes.push({ du: ajouterJours(fin, -REGLES.FENETRE_JOURS + 1), au: fin, direct: v.direct.parSemaineActive, indirect: v.indirect.parSemaineActive, frequence: v.direct.frequenceActive }); });
    }
    GROUPES.forEach(function (m) { var ps = ref[m].periodes, r = ref[m]; r.n = ps.length; if (!ps.length) return;
      var d = ps.map(function (p) { return p.direct; }), t = ps.map(function (p) { return round1(p.direct + p.indirect); }), f = ps.map(function (p) { return p.frequence; });
      r.directMin = Math.min.apply(null, d); r.directMax = Math.max.apply(null, d); r.totalMax = Math.max.apply(null, t); r.frequenceMin = Math.min.apply(null, f);
      // Niveau habituel (mediane) : les periodes a cheval sur un changement de programme tirent le minimum vers le bas, pas la mediane.
      var med = function (l) { var v = l.slice().sort(function (p, q) { return p - q; }), q = v.length >> 1; return round1(v.length % 2 ? v[q] : (v[q - 1] + v[q]) / 2); };
      r.directHabituel = med(d); r.frequenceHabituelle = med(f);
      r.du = ps[ps.length - 1].du; r.au = ps[0].au; });
    return ref;
  }
  // Volume adapte / insuffisant / excessif / indetermine, compare a la reference du muscle (jamais a un seuil universel).
  function etatVolume(m, ref, fat, vol) {
    var r = ref[m.muscle], o = { etat: "indetermine", raison: null, reference: r.n ? { periodes: r.n, du: r.du, au: r.au, directMin: r.directMin, directMax: r.directMax, totalMax: r.totalMax, frequenceMin: r.frequenceMin, directHabituel: r.directHabituel, frequenceHabituelle: r.frequenceHabituelle } : null };
    if (m.etat === "progression") { o.etat = "adapte"; return o; }
    if (["stagnation", "irregulier", "regression"].indexOf(m.etat) === -1) { o.raison = m.etat; return o; }
    if (!r.n) { o.raison = "aucune_periode_de_progression_connue"; return o; }
    var total = round1(m.directParSemaine + m.indirectParSemaine), hausse = vol.muscles[m.muscle].evolution && vol.muscles[m.muscle].evolution.statut === "hausse";
    if (m.etat === "regression" && (total > r.totalMax || hausse)) { o.etat = "excessif"; o.raison = total > r.totalMax ? "volume_total_au_dessus_de_la_reference" : "volume_en_hausse_recente"; return o; }
    if (m.etat !== "regression" && m.directParSemaine < r.directMin) {
      if (fat.utilisable && fat.elevee) { o.raison = "fatigue_elevee"; return o; }
      o.etat = "insuffisant"; o.raison = "volume_direct_sous_la_reference"; return o; }
    o.raison = "volume_dans_la_reference"; return o;
  }
  // Productivite d'un exercice sur TOUT son historique dans sa plage la plus recente : part des comparaisons fiables en progression.
  function productivite(hist) {
    var h = plageDeLaDerniere(hist).filter(aSeriesValides), f = 0, p = 0;
    for (var i = 1; i < h.length; i++) { var r = analyseExercice(h.slice(0, i + 1)).performance; if (FIABLES.indexOf(r) !== -1) { f++; if (r === "progression") p++; } }
    return { fiables: f, progressions: p, part: f ? round1(p / f * 100) : null };
  }
  function texteDuree(cd) {
    var ch = cd.seances.filter(function (x) { return Math.abs(Math.round(x.ecart / 60)) >= 1; });
    if (!ch.length) return "Durée des séances : inchangée.";
    return "Durée estimée : " + ch.map(function (x) { var mn = Math.round(x.ecart / 60); return "« " + x.nom + " » " + (mn > 0 ? "+" : "−") + Math.abs(mn) + " min"; }).join(", ") + ".";
  }

  // PROPOSITIONS. donnees : { sessions, routines, fatigue, decisions } ; options : { maintenant, normaliserNom, classements, sansDeplacements }.
  // Retour (objet neuf) : { aujourdhui, fatigue, muscles: { m: etat + volume }, exercices: [etat], propositions: [...], sansSolution: [...], adaptationAutomatique: false }
  // Proposition : { id, type: "charge"|"series"|"fourchette"|"remplacer_exercice"|"deplacer_exercice"|"echanger_exercices"|"transferer_serie", muscle,
  //   cible: { exercice, fourchette, occurrences }, avant, apres, titre, raison, mesures, duree, confiance, statut: "proposee" }.
  // 0.20.0 : chaque proposition est verifiee sur la DUREE ESTIMEE du programme (aucune seance > duree actuelle + 2 min, total
  // de la semaine non augmente). Hors de cette contrainte : pas de proposition, une ligne « sans solution » a la place.
  function propositionsAdaptation(donnees, options) {
    donnees = donnees || {}; options = options || {};
    var fnNom = typeof options.normaliserNom === "function" ? options.normaliserNom : nomParDefaut;
    var aujourdhui = options.maintenant !== undefined ? dateLocale(options.maintenant) : jourParDefaut();
    var brutes = Array.isArray(donnees.sessions) ? donnees.sessions : [], seances = normaliserSeances(brutes, options);
    var routines = Array.isArray(donnees.routines) ? donnees.routines : [];
    var optsP = { fin: aujourdhui, normaliserNom: options.normaliserNom, classements: options.classements };
    var vol = volumeMuscles(seances, optsP), perf = performanceMuscles(seances, optsP), fat = fatiguePourAdaptation(donnees.fatigue, aujourdhui);
    var decisions = lireDecisions(donnees.decisions).decisions, muscles = {}, ref = referenceMuscles(seances, aujourdhui, options);
    GROUPES.forEach(function (m) { muscles[m] = etatMuscle(m, perf, vol); muscles[m].volume = etatVolume(muscles[m], ref, fat, vol); });
    var groupes = exercicesDuProgramme(routines, fnNom), dansProgramme = {};
    groupes.forEach(function (g) { dansProgramme[g.nom] = true; });
    var principal = {}; var principalDe = function (n) { return n in principal ? principal[n] : principal[n] = classerExercice(n, options).principal; };
    // Exercices en « periode d'essai » : une proposition acceptee, moins de 2 seances faites depuis -> le nouveau programme sert de reference, on attend.
    var enEssai = {};
    Object.keys(decisions).forEach(function (k) { var d = decisions[k]; if (d.statut !== "acceptee") return;
      [d.exercice, d.apres && d.apres.exercice, d.apres && d.apres.echange && d.apres.echange.exercice, d.apres && d.apres.depuis && d.apres.depuis.exercice].forEach(function (x) {
        if (x && seancesApres(brutes, x, fnNom, d.le, x === d.exercice ? plageDecision(d, groupes) : null) < REGLES.ADAPT_SEANCES_APRES_ACCEPTATION) enEssai[x] = true; }); });
    var props = [], cibles = {}, etats = [], sansSolution = [], musclesTraites = {};
    var noteFatigue = fat.utilisable ? "Fatigue déclarée cette semaine : " + fat.score + "/" + fat.max + "." : "Fatigue non renseignée cette semaine : seule la performance mesurée est prise en compte.";
    // Verification de duree : la proposition est appliquee a une COPIE du programme, puis comparee au programme actuel.
    var verifierDuree = function (p) {
      var a = appliquerProposition(routines, p, { normaliserNom: fnNom }); if (!a.ok) return null;
      var cd = comparerDurees(routines, a.routines, REGLES.ADAPT_TOLERANCE_DUREE_S);
      p.duree = { ok: cd.ok, ecartTotalS: cd.ecartTotal, seances: cd.seances.filter(function (x) { return x.ecart; }), texte: texteDuree(cd) };
      return cd.ok;
    };
    var ajouter = function (p) {
      var touchees = [p.cible.exercice].concat(p.apres && p.apres.echange ? [p.apres.echange.exercice] : []).concat(p.apres && p.apres.depuis ? [p.apres.depuis.exercice] : []);
      if (touchees.some(function (x) { return cibles[x] || enEssai[x]; })) return false;
      if (decisionEncoreValable(decisions[p.id], brutes, touchees, fnNom, plageDecision(decisions[p.id], groupes))) return false; // refus recent ou essai en cours, memes chiffres
      // V4 : la prolongation temporaire remplace une hausse de charge impossible ; sa duree est affichee, elle ne la bloque pas.
      if (!verifierDuree(p) && p.type !== "fourchette_temporaire") return false;
      p.statut = "proposee"; touchees.forEach(function (x) { cibles[x] = true; }); props.push(p); if (p.muscle) musclesTraites[p.muscle] = true; return true;
    };
    var occ = function (g, filtre) { return g.occurrences.filter(filtre || function () { return true; }).map(function (o) { return { routineId: o.routineId, routineNom: o.routineNom, index: o.index, nom: o.nom }; }); };
    // Lot 2 : une serie n'est retiree que la ou l'exercice en a le plus (3 series un jour, 2 l'autre : seul le jour a 3 passe a 2).
    var seriesMax = function (g) { return g.occurrences.reduce(function (a, o) { return Math.max(a, o.series); }, 0); };
    var occSeriesMax = function (g) { var m = seriesMax(g); return occ(g, function (o) { return o.series === m; }); };
    // Lot 2 : baisse de charge deja acceptee, moins de 3 seances faites depuis -> aucune nouvelle baisse.
    var baisseRecente = function (nom) { return Object.keys(decisions).some(function (k) { var d = decisions[k];
      return d.statut === "acceptee" && d.exercice === nom && d.avant && d.apres && d.apres.charge > 0 && d.apres.charge < d.avant.charge && seancesApres(brutes, nom, fnNom, d.le, plageDecision(d, groupes)) < REGLES.ADAPT_SEANCES_APRES_BAISSE; }); };
    var hists = {}; var histDe = function (n) { return hists[n] = hists[n] || historiqueExercice(seances, n); };
    var stagnants = [], diagsV4 = [];
    var exRoutineDe = function (g) { var o = g.occurrences[0], r = routines.filter(function (x) { return x && String(x.id) === String(o.routineId); })[0]; return r && Array.isArray(r.exercises) ? r.exercises[o.index] : null; };
    var bilanV4De = function (g) {
      var der = null; Object.keys(decisions).forEach(function (k) { var dd = decisions[k]; if (dd.v4 && dd.statut === "acceptee" && dd.exercice === g.nom && [null, texteFourchette(g.fourchette)].indexOf(plageDecision(dd, groupes)) >= 0 && (!der || String(dd.le) > String(der.le))) der = dd; });
      return der ? { titre: der.titre, le: der.le, resultat: bilanDecisionV4(der, historiqueMemePlage(histDe(g.nom), g.fourchette), g.fourchette) } : null;
    };
    var listeReps = function (h) { return seriesValidesV4(h).map(function (st) { return st.reps; }).join(" / "); };
    var proposerV4 = function (g, muscle, cible, a4) {
      var dec = a4.decision, L = a4.diagnostic.lecture, f = enFourchette(g.fourchette), fT = texteFourchette(f), p = null;
      var mk = function (type, avant, apres, titre, raison) { return { id: idProposition(type, g.nom, g.fourchette, avant, apres), type: type, muscle: muscle, cible: cible, avant: avant, apres: apres, titre: titre, raison: raison, mesures: { v4: dec, lecture: L }, confiance: "haute", v4: true }; };
      var hp = historiqueMemePlage(histDe(g.nom), f).filter(aSeriesValides), dern = hp.slice(-2);
      var rirTxt = L && L.mesurable ? " RIR " + L.series.map(function (x) { return x.rir === null ? "?" : x.rir; }).join(" / ") + " (prévu " + L.series.map(function (x) { return chiffre(x.rirVise); }).join(" / ") + ")." : " RIR non mesuré.";
      if (dec.type === "retour") {
        var r1 = "Tes 2 séances à " + chiffre(dec.depuis) + " kg : " + dern.map(listeReps).join(", puis ") + " répétitions, sous le bas de ta fourchette " + fT + ", sans marge. ";
        p = mk("charge", { charge: dec.depuis }, { charge: dec.vers }, "Revenir de " + chiffre(dec.depuis) + " à " + chiffre(dec.vers) + " kg",
          r1 + (dec.intermediaire ? chiffre(dec.vers) + " kg est une charge que tu as déjà utilisée, entre les deux." : dec.chargeManquante ? "Aucune charge connue entre " + chiffre(dec.vers) + " et " + chiffre(dec.depuis) + " kg : le pas est grand pour cet exercice." : "") + " La hausse sera reproposée quand tu referas le haut de la fourchette avec le RIR prévu.");
      } else if (dec.type === "prolonger") {
        var raisonP = dec.apresEchec ? "Tes 2 séances à " + chiffre(dec.chargeSuivante) + " kg : " + dern.map(listeReps).join(", puis ") + " répétitions, sous " + f.min + ", et aucune charge connue entre " + chiffre(dec.charge) + " et " + chiffre(dec.chargeSuivante) + " kg. "
          : "Haut de la fourchette atteint à " + chiffre(dec.charge) + " kg, mais à " + chiffre(dec.chargeSuivante) + " kg tu as fait " + chiffre(dec.reel.repsMoy) + " répétitions en moyenne le " + dateCourte(dec.reel.date) + " (alors que tu en faisais " + chiffre(dec.reel.repsAvant) + " à " + chiffre(dec.charge) + " kg), sous le bas de ta fourchette. ";
        p = mk("fourchette_temporaire", { fourchette: fT, charge: dec.apresEchec ? dec.chargeSuivante : dec.charge }, { fourchette: dec.nouvelleFourchette, charge: dec.charge, chargeSuivante: dec.chargeSuivante, origine: fT },
          (dec.apresEchec ? "Reprendre " + chiffre(dec.charge) + " kg" : "Garder " + chiffre(dec.charge) + " kg") + " en " + dec.nouvelleFourchette + " répétitions (temporaire)",
          raisonP + "Tu montes jusqu'à " + V4.FOURCHETTE_MAX + " répétitions à " + chiffre(dec.charge) + " kg, toujours +1 par séance. " + chiffre(dec.chargeSuivante) + " kg sera reproposé quand tu feras " + V4.FOURCHETTE_MAX + " sur toutes les séries, et la fourchette " + fT + " reviendra avec cette hausse.");
      } else if (dec.type === "hausse") {
        var att = dec.reel ? "À " + chiffre(dec.vers) + " kg, tu as déjà fait " + chiffre(dec.reel.repsMoy) + " répétitions en moyenne (le " + dateCourte(dec.reel.date) + ")." : dec.estimation !== null ? "Estimation à " + chiffre(dec.vers) + " kg : environ " + chiffre(dec.estimation) + " répétitions" + (dec.estimation < f.min ? ", sous ta fourchette" : "") + "." : "";
        var apres = { charge: dec.vers }; if (dec.retablirFourchette) apres.retablirFourchette = dec.retablirFourchette;
        p = mk("charge", { charge: dec.depuis }, apres, "Passer de " + chiffre(dec.depuis) + " à " + chiffre(dec.vers) + " kg",
          "Haut de ta fourchette " + fT + " atteint : " + listeReps(hp[hp.length - 1]) + "." + rirTxt + (dec.sansRir ? " 2 séances de suite au haut." : "") + " " + att + " Objectif : au moins " + (dec.retablirFourchette ? enFourchette(dec.retablirFourchette).min : f.min) + " répétitions par série" + (dec.retablirFourchette ? ", fourchette " + dec.retablirFourchette + " rétablie" : "") + ".");
      }
      if (p) ajouter(p);
    };
    // 1. Exercices : charge (0.18.0 / 0.19.0, inchange) ; les stagnations sont traitees apres les muscles.
    var jourS = datesSeances(seances, aujourdhui), reprises = jourS.filter(function (d, i) { return i && joursEntre(jourS[i - 1], d) >= V4.PAUSE_GENERALE_JOURS; });
    var lus = groupes.map(function (g) {
      var c = { principal: principalDe(g.nom) }, e = etatExerciceProgramme(histDe(g.nom), g.fourchette, g.nom, aujourdhui);
      e.exercice = g.nom; e.muscle = c.principal; e.enEssai = !!enEssai[g.nom]; etats.push(e);
      var a4 = options.v4 ? analyseExerciceV4(histDe(g.nom), g.fourchette, exRoutineDe(g), aujourdhui) : null;
      if (a4) { a4.diagnostic.exercice = g.nom; a4.diagnostic.enEssai = e.enEssai; a4.diagnostic.bilan = bilanV4De(g); diagsV4.push(a4.diagnostic);
        // Bloque depuis 5 semaines : stagnation, meme si une seance isolee fait +1. Jamais en haut de fourchette (il manque une charge) ni pendant une baisse confirmee.
        // Fatigue declaree : le coach demande de ne pas chercher de repetition en plus, des resultats plats sont donc normaux.
        var bloc = !(fat.utilisable && fat.elevee) && a4.diagnostic.phase === "montee" && e.etat !== "regression" ? blocageV4(histDe(g.nom), g.fourchette, reprises) : null;
        // Baisse lente : une repetition perdue de temps en temps ne declenche pas la regle des 3 seances de suite, mais se voit sur 5 semaines.
        var lente = !bloc && e.etat !== "regression" && a4.diagnostic.phase !== "reprise" ? baisseLenteV4(histDe(g.nom), g.fourchette, reprises) : null;
        if (lente) { e.etat = "regression"; e.baisseLente = lente; a4.diagnostic.signaux.push("baisse_lente"); }
        // Quelques seances identiques de suite sont normales : « stagnation » seulement si la lecture sur 5 semaines la confirme.
        if (e.etat === "stagnation" && !bloc) { e.etat = "stable"; a4.diagnostic.signaux.push("stable_recent"); }
        if (bloc) { e.etat = "stagnation"; e.blocage = bloc; a4.diagnostic.signaux.push("blocage"); a4.diagnostic.parDefaut = false;
          a4.diagnostic.conseil = "Garde " + chiffre(bloc.charge) + " kg : pas de vraie progression depuis le " + dateCourte(bloc.depuis) + " (" + bloc.seances + " séances)."; }
        var suite = { stable: "résultats stables, sans progrès pour l'instant.", regression: "résultats en baisse sur tes dernières séances.", baisse_a_confirmer: "légère baisse, à confirmer à ta prochaine séance." }[e.etat];
        if (a4.diagnostic.parDefaut && suite) a4.diagnostic.conseil = a4.diagnostic.conseil.replace("progression normale.", suite); }
      return { g: g, c: c, e: e, a4: a4 };
    });
    // Coach V4 : un muscle dont la moitie ou plus des exercices lisibles baisse lentement est en baisse, meme si aucune seance isolee ne le montre.
    // Son volume est relu en consequence (trop de volume est une cause possible).
    if (options.v4) GROUPES.forEach(function (mu) {
      var M = muscles[mu], xs = lus.filter(function (x) { return x.c.principal === mu && ["progression", "progression_rapide", "stable", "stagnation", "regression", "baisse_a_confirmer", "plafond"].indexOf(x.e.etat) >= 0; });
      var lentes = xs.filter(function (x) { return x.e.baisseLente; }).length, montent = xs.filter(function (x) { return x.e.etat === "progression" || x.e.etat === "progression_rapide"; }).length;
      if (!lentes || lentes * 2 < xs.length || montent >= lentes || ["progression", "stagnation", "irregulier", "donnees_insuffisantes"].indexOf(M.etat) < 0) return;
      M.etat = "regression"; M.raison = "baisse_lente"; M.volume = etatVolume(M, ref, fat, vol);
    });
    lus.forEach(function (x) {
      var g = x.g, c = x.c, e = x.e, a4 = x.a4;
      if (e.enEssai || !c.principal) return;
      var seriesAvant = seriesMax(g), fT = texteFourchette(g.fourchette);
      var cible = { exercice: g.nom, fourchette: fT, occurrences: occ(g) };
      var base = function (type, avant, apres, titre, raison, mesures, confiance) {
        return { id: idProposition(type, g.nom, g.fourchette, avant, apres), type: type, muscle: c.principal, cible: type === "series" ? { exercice: g.nom, fourchette: fT, occurrences: occSeriesMax(g) } : cible, avant: avant, apres: apres, titre: titre, raison: raison, mesures: mesures, confiance: confiance };
      };
      var d = e.derniere, ch = d ? d.chargeMax : 0;
      // V4 : priorite au retour apres une hausse ratee (puis baisse, puis hausse).
      if (a4 && a4.decision && (a4.decision.type === "retour" || a4.decision.apresEchec)) { proposerV4(g, c.principal, cible, a4); return; }
      if (e.etat === "regression" && baisseRecente(g.nom)) {
        if (a4) { a4.diagnostic.signaux.push("baisse_recente"); a4.diagnostic.conseil = "Charge déjà baissée il y a peu : garde " + chiffre(ch) + " kg, une nouvelle baisse se juge sur " + REGLES.ADAPT_SEANCES_APRES_BAISSE + " séances à cette charge."; }
        return;
      }
      if (e.etat === "regression") {
        var lt = e.baisseLente, dg = lt ? { mode: "reps", mesure: { derniere: lt.apres }, perte: round1(lt.avant - lt.apres) } : e.diagnostic, unite = dg.mode === "force" ? "force estimée" : "volume de travail";
        var debut = round1(dg.mesure.derniere + (dg.perte || 0)), pct = debut > 0 ? round1((dg.perte || 0) / debut * 100) : null;
        var mesR = { periode: { du: null, au: e.derniereDate }, seances: 3, mesure: unite, debut: debut, fin: dg.mesure.derniere, baissePct: pct, fatigue: fat.utilisable ? fat.score : null };
        var phrase = "Baisse sur tes 3 dernières séances comparables en " + fT + " : " + unite + " " + chiffre(debut) + " kg → " + chiffre(dg.mesure.derniere) + " kg" + (pct !== null ? " (−" + chiffre(pct) + " %)" : "") + ". ";
        if (lt) { mesR.seances = lt.seances; mesR.mesure = "répétitions par série"; mesR.periode.du = lt.depuis;
          phrase = "Baisse lente depuis le " + dateCourte(lt.depuis) + " (" + lt.seances + " séances à " + chiffre(lt.charge) + " kg) : " + chiffre(lt.avant) + " → " + chiffre(lt.apres) + " répétitions par série (−" + chiffre(lt.pct) + " %). ";
          a4.diagnostic.conseil = phrase + "Garde " + chiffre(ch) + " kg pour l'instant."; }
        var Mu = muscles[c.principal], vEx = Mu && Mu.volume.etat === "excessif" ? Mu.volume : null;
        if (fat.utilisable && fat.elevee && seriesAvant > REGLES.ADAPT_SERIES_MIN) {
          ajouter(base("series", { series: seriesAvant }, { series: seriesAvant - 1 }, g.nom + " : " + (seriesAvant - 1) + " séries au lieu de " + seriesAvant,
            phrase + "Fatigue déclarée élevée (" + fat.score + "/" + fat.max + ") : une série de moins pour récupérer.", mesR, "moyenne"));
        } else if (vEx && seriesAvant > REGLES.ADAPT_SERIES_MIN) {
          // 0.20.0 : baisse avec un volume au-dessus de la reference du muscle -> une serie de moins plutot qu'une charge plus basse.
          ajouter(base("series", { series: seriesAvant }, { series: seriesAvant - 1 }, g.nom + " : " + (seriesAvant - 1) + " séries au lieu de " + seriesAvant,
            phrase + Mu.libelle + " : " + chiffre(Mu.directParSemaine) + " séries directes + " + chiffre(Mu.indirectParSemaine) + " indirectes par semaine, plus que lors de tes " + vEx.reference.periodes + " période" + (vEx.reference.periodes > 1 ? "s" : "") + " de 4 semaines où il progressait (" + chiffre(vEx.reference.totalMax) + " au plus) : une série de moins.",
            Object.assign({ volume: vEx }, mesR), "moyenne"));
        } else if (a4 && !e.conventionnelle && ch > 0) {
          var b4 = baisseV4(ch, chargesConnues(histDe(g.nom)), a4.diagnostic.lecture ? a4.diagnostic.lecture.tendance : null, !!(a4.diagnostic.lecture && a4.diagnostic.lecture.mesurable));
          if (b4.type === "baisse") { var pb = base("charge", { charge: ch }, { charge: b4.vers }, "Baisser de " + chiffre(ch) + " à " + chiffre(b4.vers) + " kg",
            phrase + "Charge déjà utilisée la plus proche de −5 % : " + chiffre(b4.vers) + " kg (−" + chiffre(b4.pct) + " %). " + noteFatigue, mesR, "moyenne"); pb.v4 = true; ajouter(pb); }
          else { a4.diagnostic.conseil = phrase + b4.texte; a4.diagnostic.signaux.push(b4.type); }
        } else if (!e.conventionnelle && ch > 0) {
          var inc = incrementPour(ch), nv = arrondiCharge(ch * (1 - REGLES.ADAPT_BAISSE_CHARGE_PCT), inc, -1); if (nv >= ch) nv = Math.round((ch - inc) * 100) / 100;
          if (nv > 0) ajouter(base("charge", { charge: ch }, { charge: nv }, g.nom + " : reprendre à " + chiffre(nv) + " kg (au lieu de " + chiffre(ch) + ")",
            phrase + noteFatigue, mesR, "moyenne"));
        }
        return;
      }
      if (a4) { if (a4.decision) proposerV4(g, c.principal, cible, a4); if (e.etat === "stagnation") stagnants.push({ g: g, e: e }); return; }
      if (e.etat === "plafond" && !e.conventionnelle && ch > 0) {
        var inc2 = incrementPour(ch), nv2 = Math.round((ch + inc2) * 100) / 100;
        ajouter(base("charge", { charge: ch }, { charge: nv2 }, g.nom + " : passer à " + chiffre(nv2) + " kg",
          (e.diagnostic.seancesAuPlafond || 3) + " séances à " + chiffre(ch) + " kg avec " + chiffre(d.repsMoy) + " reps en moyenne : haut de ta fourchette " + fT + " atteint. Tu repartiras à " + g.fourchette.min + " reps, puis tu remonteras vers " + g.fourchette.max + ".",
          { seances: e.diagnostic.seancesAuPlafond || 3, charge: ch, repsMoy: round1(d.repsMoy), fourchette: fT, au: e.derniereDate }, "haute"));
        return;
      }
      if (e.etat === "stagnation") stagnants.push({ g: g, e: e });
    });
    // Remplacant : un exercice DEJA FAIT, meme muscle principal, absent du programme, plus productif que l'exercice actuel dans son historique.
    var remplacant = function (g, muscle) {
      var prodA = productivite(histDe(g.nom)), best = null, vus = {};
      seances.forEach(function (s) { s.exercices.forEach(function (x) {
        if (vus[x.nom] || dansProgramme[x.nom] || x.nom === g.nom) return; vus[x.nom] = true;
        if (principalDe(x.nom) !== muscle) return;
        var pr = productivite(histDe(x.nom)); if (pr.fiables < REGLES.ADAPT_REMPLACANT_MIN_COMPARAISONS || !(pr.part > (prodA.part || 0))) return;
        if (!best || pr.part > best.prod.part) best = { nom: x.nom, prod: pr, derniere: histDe(x.nom).filter(aSeriesValides).slice(-1)[0].date };
      }); });
      return best ? { nom: best.nom, prod: best.prod, actuel: prodA, derniere: best.derniere } : null;
    };
    var propRemplacer = function (g, mu, phrase, mes) {
      var r = remplacant(g, mu); if (!r) return false;
      return ajouter({ id: idProposition("remplacer_exercice", g.nom, g.fourchette, { exercice: g.nom }, { exercice: r.nom }), type: "remplacer_exercice", muscle: mu,
        cible: { exercice: g.nom, fourchette: texteFourchette(g.fourchette), occurrences: occ(g) }, avant: { exercice: g.nom }, apres: { exercice: r.nom },
        titre: "Remplacer " + g.nom + " par " + r.nom,
        raison: phrase + r.nom + " (même muscle) a progressé dans " + chiffre(r.prod.part) + " % de tes séances comparables (" + r.prod.progressions + " sur " + r.prod.fiables + "), contre " + chiffre(r.actuel.part || 0) + " % pour " + g.nom + ". Mêmes séries et même plage.",
        mesures: Object.assign({ remplacant: r }, mes || {}), confiance: "moyenne" });
    };
    // 2. Muscles dont le volume est excessif ou insuffisant au regard de LEUR reference. Ordre : repartir, remplacer, reduire, echanger une serie.
    var exosDuMuscle = function (mu) { return groupes.filter(function (g) { return principalDe(g.nom) === mu; }); };
    var dureeEx = function (o) { var r = routines.filter(function (x) { return x && String(x.id) === String(o.routineId); })[0]; return r ? dureeExercice(r.exercises[o.index]) : 0; };
    GROUPES.forEach(function (mu) {
      var m = muscles[mu], v = m.volume; if (v.etat !== "excessif" && v.etat !== "insuffisant") return;
      if (musclesTraites[mu]) return; // une seule modification a la fois par muscle
      var R = v.reference, gs = exosDuMuscle(mu).filter(function (g) { return !enEssai[g.nom] && !cibles[g.nom]; }); if (!gs.length) return;
      var lib = m.libelle, perio = R.periodes + " période" + (R.periodes > 1 ? "s" : "") + " de 4 semaines où il progressait (entre le " + dateCourte(R.du) + " et le " + dateCourte(R.au) + ")";
      var constat = v.etat === "excessif"
        ? lib + " en baisse sur 28 jours avec " + chiffre(m.directParSemaine) + " séries directes + " + chiffre(m.indirectParSemaine) + " indirectes par semaine, plus que lors de tes " + perio + " : " + chiffre(R.totalMax) + " au plus. "
        : lib + " sans progression sur 28 jours avec " + chiffre(m.directParSemaine) + " séries directes par semaine, moins que lors de tes " + perio + " : " + chiffre(R.directMin) + " à " + chiffre(R.directMax) + " séries directes. ";
      var mes = { volume: v, directParSemaine: m.directParSemaine, indirectParSemaine: m.indirectParSemaine, frequence: m.frequence, compte: m.compte || null };
      // a) Repartir : tout le travail du muscle dans une seance, frequence plus basse que dans ses periodes de progression.
      var routinesMu = distinctes(gs.reduce(function (a, g) { return a.concat(g.occurrences.map(function (o) { return { r: String(o.routineId) }; })); }, []), "r");
      // options.sansDeplacements : aucun deplacement, echange ni transfert de serie entre exercices (page coach, phase de test).
      if (!options.sansDeplacements && routinesMu.length === 1 && gs.length >= 2 && m.frequence < R.frequenceMin) {
        var g = gs[gs.length - 1], o = g.occurrences[0];
        var autres = routines.filter(function (r) { return r && String(r.id) !== routinesMu[0] && Array.isArray(r.exercises); }).sort(function (a, b) { return dureeRoutine(a).secondes - dureeRoutine(b).secondes; });
        var phraseR = constat + "Tout est dans « " + o.routineNom + " », " + chiffre(m.frequence) + " fois par semaine (au moins " + chiffre(R.frequenceMin) + " quand il progressait). ";
        for (var i = 0; i < autres.length; i++) {
          var dest = autres[i];
          if (ajouter({ id: idProposition("deplacer_exercice", g.nom, g.fourchette, { routineId: o.routineId }, { routineId: dest.id }), type: "deplacer_exercice", muscle: mu,
            cible: { exercice: g.nom, fourchette: texteFourchette(g.fourchette), occurrences: occ(g, function (x) { return x === o; }) }, avant: { routineId: o.routineId, routineNom: o.routineNom }, apres: { routineId: dest.id, routineNom: dest.name || "" },
            titre: "Déplacer " + g.nom + " vers « " + (dest.name || "autre séance") + " »", raison: phraseR + "Le répartir sur deux séances augmente la fréquence sans ajouter de série.", mesures: mes, confiance: m.confiance || "moyenne" })) return;
          // Destination trop longue : echange avec un exercice de duree proche d'un muscle qui progresse.
          var dO = dureeEx(o), candidats = (dest.exercises || []).map(function (x, idx) { return { x: x, idx: idx }; }).filter(function (y) {
            var n = y.x && !estActivation(y.x) && y.x.name ? fnNom(y.x.name) : null, pm = n ? principalDe(n) : null; return pm && pm !== mu && muscles[pm] && muscles[pm].etat === "progression" && !cibles[n] && !enEssai[n]; })
            .sort(function (a, b) { return Math.abs(dureeExercice(a.x) - dO) - Math.abs(dureeExercice(b.x) - dO); });
          for (var j = 0; j < candidats.length; j++) { var y = candidats[j], ny = fnNom(y.x.name), fy = texteFourchette(lireFourchette(y.x.repsTarget || REGLES.FOURCHETTE_DEFAUT));
            if (ajouter({ id: idProposition("echanger_exercices", g.nom, g.fourchette, { routineId: o.routineId }, { routineId: dest.id, avec: ny }), type: "echanger_exercices", muscle: mu,
              cible: { exercice: g.nom, fourchette: texteFourchette(g.fourchette), occurrences: occ(g, function (x) { return x === o; }) }, avant: { routineId: o.routineId, routineNom: o.routineNom },
              apres: { routineId: dest.id, routineNom: dest.name || "", echange: { exercice: ny, fourchette: fy, routineId: dest.id, index: y.idx } },
              titre: "Échanger " + g.nom + " (« " + o.routineNom + " ») et " + ny + " (« " + (dest.name || "") + " »)",
              raison: phraseR + "L'échange avec " + ny + " (" + muscles[principalDe(ny)].libelle.toLowerCase() + ", qui progresse) répartit le travail sans rallonger les séances.", mesures: mes, confiance: m.confiance || "moyenne" })) return; }
        }
      }
      // b) Remplacer l'exercice le moins productif du muscle par un exercice deja fait qui a mieux progresse.
      var parProd = gs.slice().sort(function (a, b) { return (productivite(histDe(a.nom)).part || 0) - (productivite(histDe(b.nom)).part || 0); });
      for (var k = 0; k < parProd.length; k++) if (propRemplacer(parProd[k], mu, constat, mes)) return;
      // c) Reduire (excessif) : une serie de moins sur l'exercice le plus charge du muscle.
      if (v.etat === "excessif") {
        var red = gs.filter(function (g) { return seriesMax(g) > REGLES.ADAPT_SERIES_MIN; }).sort(function (a, b) { return seriesMax(b) - seriesMax(a); })[0];
        if (red) { var sa = seriesMax(red);
          if (ajouter({ id: idProposition("series", red.nom, red.fourchette, { series: sa }, { series: sa - 1 }), type: "series", muscle: mu,
            cible: { exercice: red.nom, fourchette: texteFourchette(red.fourchette), occurrences: occSeriesMax(red) }, avant: { series: sa }, apres: { series: sa - 1 },
            titre: red.nom + " : " + (sa - 1) + " séries au lieu de " + sa, raison: constat + noteFatigue, mesures: mes, confiance: m.confiance || "moyenne" })) return; }
      }
      // d) Insuffisant : echanger une serie dans la MEME seance, prise a un muscle qui progresse au-dessus de sa propre reference.
      //    Jamais si le muscle est deja plus sollicite en indirect qu'en direct (risque de surcharge).
      if (!options.sansDeplacements && v.etat === "insuffisant" && m.indirectParSemaine < m.directParSemaine) {
        for (var a = 0; a < gs.length; a++) { var ga = gs[a]; if (ga.occurrences[0].series >= REGLES.ADAPT_SERIES_MAX) continue;
          for (var b = 0; b < ga.occurrences.length; b++) { var oa = ga.occurrences[b], rr = routines.filter(function (x) { return x && String(x.id) === String(oa.routineId); })[0]; if (!rr) continue;
            var donneurs = rr.exercises.map(function (x, idx) { return { x: x, idx: idx }; }).filter(function (y) {
              var n = y.x && !estActivation(y.x) && y.x.name ? fnNom(y.x.name) : null, pm = n ? principalDe(n) : null, M = pm ? muscles[pm] : null;
              return M && pm !== mu && M.etat === "progression" && M.volume.reference && M.directParSemaine > M.volume.reference.directMin && (int(y.x.sets) || REGLES.SERIES_PREVUES_DEFAUT) > REGLES.ADAPT_SERIES_MIN && !cibles[n] && !enEssai[n]; })
              .sort(function (p, q) { var P = muscles[principalDe(fnNom(p.x.name))], Q = muscles[principalDe(fnNom(q.x.name))]; return (Q.directParSemaine - Q.volume.reference.directMin) - (P.directParSemaine - P.volume.reference.directMin); });
            for (var c = 0; c < donneurs.length; c++) { var dn = donneurs[c], nd = fnNom(dn.x.name), Md = muscles[principalDe(nd)], sd = int(dn.x.sets) || REGLES.SERIES_PREVUES_DEFAUT, sA = oa.series;
              var fd = texteFourchette(lireFourchette(dn.x.repsTarget || REGLES.FOURCHETTE_DEFAUT));
              if (ajouter({ id: idProposition("transferer_serie", ga.nom, ga.fourchette, { series: sA }, { series: sA + 1, depuis: nd }), type: "transferer_serie", muscle: mu,
                cible: { exercice: ga.nom, fourchette: texteFourchette(ga.fourchette), occurrences: [{ routineId: oa.routineId, routineNom: oa.routineNom, index: oa.index, nom: oa.nom }] },
                avant: { series: sA }, apres: { series: sA + 1, depuis: { exercice: nd, fourchette: fd, routineId: oa.routineId, index: dn.idx, series: sd - 1 } },
                titre: "« " + oa.routineNom + " » : " + ga.nom + " " + (sA + 1) + " séries, " + nd + " " + (sd - 1) + " séries",
                raison: constat + Md.libelle + " progresse avec " + chiffre(Md.directParSemaine) + " séries par semaine (il progressait déjà avec " + chiffre(Md.volume.reference.directMin) + " par semaine) : une de ses séries passe à " + lib.toLowerCase() + ", sans allonger la séance.",
                mesures: Object.assign({ donneur: { exercice: nd, muscle: principalDe(nd), directParSemaine: Md.directParSemaine, reference: Md.volume.reference } }, mes), confiance: "moyenne" })) return; }
          }
        }
      }
      sansSolution.push({ muscle: mu, libelle: lib, etat: v.etat, texte: lib + " : " + (v.etat === "excessif" ? "volume au-dessus de ta référence" : "volume sous ta référence") + ", aucune solution sans rallonger tes séances." });
    });
    // 3. Exercices qui stagnent (muscle sans probleme de volume, ou deja traite) : remplacer, sinon nouvelle plage apres 8 semaines.
    stagnants.forEach(function (x) {
      var g = x.g, e = x.e, mu = e.muscle, m = muscles[mu]; if (cibles[g.nom] || musclesTraites[mu]) return;
      var fT = texteFourchette(g.fourchette), dates = e.comparaisons.map(function (c) { return dateCourte(c.date); }).join(", ");
      var phraseS = "Aucune progression sur tes " + e.comparaisons.length + " dernières séances comparables en " + fT + " (" + dates + "). ";
      var mesS = { comparaisons: e.comparaisons, directParSemaine: m.directParSemaine, indirectParSemaine: m.indirectParSemaine, frequence: m.frequence, volume: m.volume };
      if (propRemplacer(g, mu, phraseS, mesS)) return;
      var nf = nouvelleFourchette(g.fourchette, e.mode);
      if (e.depuis && joursEntre(e.depuis, aujourdhui) >= REGLES.ADAPT_MEME_PLAGE_JOURS && nf) {
        var nfT = nf.min + "-" + nf.max, semaines = Math.floor(joursEntre(e.depuis, aujourdhui) / 7);
        ajouter({ id: idProposition("fourchette", g.nom, g.fourchette, { fourchette: fT }, { fourchette: nfT }), type: "fourchette", muscle: mu,
          cible: { exercice: g.nom, fourchette: fT, occurrences: occ(g) }, avant: { fourchette: fT }, apres: { fourchette: nfT },
          titre: g.nom + " : passer en " + nfT + " répétitions", raison: phraseS + "Même plage " + fT + " depuis " + semaines + " semaines : une nouvelle plage relance la progression.",
          mesures: Object.assign({ depuis: e.depuis, semaines: semaines }, mesS), confiance: "moyenne" });
      }
    });
    var resultat = { version: VERSION, aujourdhui: aujourdhui, fatigue: fat, muscles: muscles, exercices: etats, propositions: props, sansSolution: sansSolution,
      duree: dureeProgramme(routines), rir: options.v4 ? { utilise: true, raison: "coach V4 : RIR lus série par série" } : { utilise: false, raison: "les RIR ne servent pas aux propositions tant qu'ils ne sont pas saisis" },
      adaptationAutomatique: false };
    if (options.v4) resultat.v4 = { exercices: diagsV4 };
    return resultat;
  }

  // Applique UNE proposition acceptee. Renvoie un NOUVEAU programme (les routines recues ne sont jamais modifiees) :
  //   { ok: true, routines, modifiees: [routineId] } ou { ok: false, raison: "programme_modifie" | "proposition_invalide" }.
  // Securite : si le programme a change depuis la proposition (exercice deplace, series ou plage modifiees), rien n'est applique.
  function appliquerProposition(routines, proposition, options) {
    options = options || {};
    var fnNom = typeof options.normaliserNom === "function" ? options.normaliserNom : nomParDefaut;
    if (!proposition || !proposition.cible || !Array.isArray(proposition.cible.occurrences) || !proposition.cible.occurrences.length) return { ok: false, raison: "proposition_invalide" };
    var out = JSON.parse(JSON.stringify(Array.isArray(routines) ? routines : [])), p = proposition, le = options.le || null, modifiees = [];
    var trouver = function (o) {
      var r = out.filter(function (x) { return x && String(x.id) === String(o.routineId); })[0]; if (!r || !Array.isArray(r.exercises)) return null;
      var e = r.exercises[o.index];
      var ok = function (x) { return x && !estActivation(x) && fnNom(x.name) === p.cible.exercice && texteFourchette(lireFourchette(x.repsTarget || REGLES.FOURCHETTE_DEFAUT)) === p.cible.fourchette; };
      if (!ok(e)) { var i = r.exercises.findIndex(ok); if (i === -1) return null; e = r.exercises[i]; o = { routineId: o.routineId, index: i }; }
      return { r: r, e: e, index: r.exercises.indexOf(e) };
    };
    var cibles = p.cible.occurrences.map(trouver);
    if (cibles.some(function (x) { return !x; })) return { ok: false, raison: "programme_modifie" };
    var series = function (e) { return int(e.sets) || REGLES.SERIES_PREVUES_DEFAUT; };
    if (p.type === "series" && cibles.some(function (x) { return series(x.e) !== p.avant.series; })) return { ok: false, raison: "programme_modifie" };
    if (p.type === "remplacer_exercice" && out.some(function (r) { return (r.exercises || []).some(function (e) { return e && fnNom(e.name) === p.apres.exercice; }); })) return { ok: false, raison: "programme_modifie" };
    if (p.type === "deplacer_exercice") {
      var dest = out.filter(function (x) { return x && String(x.id) === String(p.apres.routineId); })[0];
      if (!dest || !Array.isArray(dest.exercises)) return { ok: false, raison: "programme_modifie" };
      var c0 = cibles[0], ex = c0.r.exercises.splice(c0.index, 1)[0]; dest.exercises.push(ex);
      return { ok: true, routines: out, modifiees: [c0.r.id, dest.id] };
    }
    // 0.20.0 : echange de deux exercices entre deux seances ; transfert d'une serie entre deux exercices d'une meme seance.
    var autre = function (d) {
      var r = out.filter(function (x) { return x && String(x.id) === String(d.routineId); })[0]; if (!r || !Array.isArray(r.exercises)) return null;
      var ok = function (x) { return x && !estActivation(x) && fnNom(x.name) === d.exercice && texteFourchette(lireFourchette(x.repsTarget || REGLES.FOURCHETTE_DEFAUT)) === d.fourchette; };
      var i = ok(r.exercises[d.index]) ? d.index : r.exercises.findIndex(ok); return i === -1 ? null : { r: r, e: r.exercises[i], index: i };
    };
    if (p.type === "echanger_exercices") {
      var y = p.apres && p.apres.echange ? autre(p.apres.echange) : null, x0 = cibles[0]; if (!y || y.r === x0.r) return { ok: false, raison: "programme_modifie" };
      var ex1 = x0.r.exercises[x0.index]; x0.r.exercises[x0.index] = y.r.exercises[y.index]; y.r.exercises[y.index] = ex1; // chacun prend la place de l'autre
      return { ok: true, routines: out, modifiees: [x0.r.id, y.r.id] };
    }
    if (p.type === "transferer_serie") {
      var dz = p.apres && p.apres.depuis ? autre(p.apres.depuis) : null, xz = cibles[0];
      if (!dz || dz.r !== xz.r || series(xz.e) !== p.avant.series || series(dz.e) !== p.apres.depuis.series + 1) return { ok: false, raison: "programme_modifie" };
      xz.e.sets = p.apres.series; dz.e.sets = p.apres.depuis.series;
      return { ok: true, routines: out, modifiees: [xz.r.id] };
    }
    cibles.forEach(function (x) {
      if (p.type === "charge") { x.e.chargeCible = p.apres.charge; x.e.chargeCibleLe = le; x.e.chargeCiblePlage = texteFourchette(lireFourchette(p.apres.retablirFourchette || (p.type === "charge" ? p.cible.fourchette : p.apres.fourchette)));
        if (p.apres.retablirFourchette) { x.e.repsTarget = p.apres.retablirFourchette; delete x.e.fourchetteOrigine; delete x.e.chargeSuivanteV4; } }
      else if (p.type === "fourchette_temporaire") { x.e.repsTarget = p.apres.fourchette; x.e.fourchetteOrigine = p.apres.origine; x.e.chargeSuivanteV4 = p.apres.chargeSuivante;
        if (p.apres.charge !== p.avant.charge) { x.e.chargeCible = p.apres.charge; x.e.chargeCibleLe = le; x.e.chargeCiblePlage = texteFourchette(lireFourchette(p.apres.retablirFourchette || (p.type === "charge" ? p.cible.fourchette : p.apres.fourchette))); } else { delete x.e.chargeCible; delete x.e.chargeCibleLe; delete x.e.chargeCiblePlage; } }
      else if (p.type === "series") x.e.sets = p.apres.series;
      else if (p.type === "fourchette") { x.e.repsTarget = p.apres.fourchette; delete x.e.chargeCible; delete x.e.chargeCibleLe; delete x.e.chargeCiblePlage; }
      else if (p.type === "remplacer_exercice") { x.e.name = p.apres.exercice; delete x.e.chargeCible; delete x.e.chargeCibleLe; delete x.e.chargeCiblePlage; }
      if (modifiees.indexOf(x.r.id) === -1) modifiees.push(x.r.id);
    });
    if (["charge", "series", "fourchette", "remplacer_exercice", "fourchette_temporaire"].indexOf(p.type) === -1) return { ok: false, raison: "proposition_invalide" };
    return { ok: true, routines: out, modifiees: modifiees };
  }

  // Charge proposee par le coach (proposition acceptee) pour le pre-remplissage : valable jusqu'a la premiere seance faite avec cet
  // exercice APRES l'acceptation. Ensuite, la derniere seance redevient la reference (regle 1). Renvoie la charge ou null.
  function chargeCibleActive(exRoutine, sessions, options) {
    var c = exRoutine ? num(exRoutine.chargeCible) : null; if (!(c > 0) || !exRoutine.chargeCibleLe) return null;
    var fnNom = options && typeof options.normaliserNom === "function" ? options.normaliserNom : nomParDefaut;
    // chargeCiblePlage : fourchette ou la charge a ete acceptee. Fourchette changee depuis = charge plus valable. Ancienne decision sans plage : regle d'avant.
    var pl = exRoutine.chargeCiblePlage || null; if (pl && texteFourchette(lireFourchette(exRoutine.repsTarget || REGLES.FOURCHETTE_DEFAUT)) !== pl) return null;
    return seancesApres(sessions, fnNom(exRoutine.name), fnNom, exRoutine.chargeCibleLe, pl) === 0 ? c : null;
  }


  // ═══════════════════════ 5 quater. COACH V4 (0.21.0) : RIR serie par serie, capacite, charges lues dans l'historique ═══════════════════════
  // Regles V4 validees par l'utilisateur le 30/11/2026 (document « Coach Tatanka : regles V4 »). Utilisees SEULEMENT quand l'appli
  // passe options.v4 = true (compte de l'utilisateur + interrupteur DATA). Sans cette option, rien ne change.
  // La progression des repetitions (conseilProgression : +1 rep par seance, derniere serie d'abord puis remontee) n'est PAS touchee.
  var V4 = Object.freeze({
    C_DEFAUT: 1,            // RIR de base des dernieres series (1re moitie : C + 1)
    PLAFOND_RIR: 2,         // le RIR vise ne depasse jamais 2
    PLACE_FORTE: 0.25,      // place dans la fourchette < 25 % : +1
    PLACE_MOYENNE: 0.5,     // < 50 % : +0,5
    TOLERANCE: 1.5,         // ecart conforme : -1,5 a +1,5 ; facile >= +2 ; difficile <= -2
    CAPACITE_SEUIL: 2,      // variation de capacite d'une serie : +/-2 (ou +/-1 deux fois de suite sur la meme serie)
    HAUSSE_MAX_PCT: 0.25,   // charge suivante lue dans l'historique : au plus +25 %
    BAISSE_CIBLE_PCT: 0.05, // baisse visee : -5 %
    BAISSE_MAX_PCT: 0.10,   // jamais plus de -10 % : sinon « charge adaptee manquante »
    FOURCHETTE_MAX: 15,     // prolongation temporaire jusqu'a 15 repetitions
    // Vraie stagnation (26/12/2026) : meme charge, meme fourchette, au moins 6 seances sur 5 semaines (toutes les seances de la periode) ; la
    // 2e moitie ne fait pas mieux que la 1re de plus d'un quart de repetition par serie. Une repetition de plus ou de moins d'une seance a l'autre ne change rien.
    BLOCAGE_SEANCES: 6, BLOCAGE_SEANCES_RIR: 8, BLOCAGE_JOURS: 35, BLOCAGE_GAIN: 0.25, BLOCAGE_BAISSE: 0.5, BLOCAGE_PAUSE_JOURS: 14, PAUSE_GENERALE_JOURS: 10, BLOCAGE_RIR_REPS_MAX: 20, BLOCAGE_BAISSE_PCT: 0.02, BLOCAGE_ECART: 1.25, BLOCAGE_ECART_PCT: 0.04,
    BAISSE_LENTE_REPS: 1, BAISSE_LENTE_PCT: 0.03, BAISSE_LENTE_REMONTEE: 0.1
  });
  function plafondEntier(x) { return Math.ceil(x - 1e-9); }
  // RIR vise de la serie k (1..n) : P(k) = C + 1 sur la 1re moitie, C ensuite ; + ajustement selon la place des repetitions
  // de CETTE serie dans la fourchette ; plafonne a 2.
  function rirViseV4(k, n, reps, fourchette, C) {
    var f = enFourchette(fourchette), c = C === 0 ? 0 : V4.C_DEFAUT, P = k <= Math.floor(n / 2) ? c + 1 : c, r = int(reps), aj = 0;
    if (f.type === "reps" && f.max > f.min && r !== null && r > 0) { var p = (r - f.min) / (f.max - f.min); aj = p < V4.PLACE_FORTE ? 1 : p < V4.PLACE_MOYENNE ? 0.5 : 0; }
    return Math.min(V4.PLAFOND_RIR, P + aj);
  }
  // RIR reel utilisable : seulement s'il a ete choisi par l'utilisateur (rirSaisi). rirReel (copie du vrai RIR) est lu d'abord.
  function rirUtilisableV4(st) { if (!st || st.statutRir !== "saisi") return null; return st.rirReel !== null && st.rirReel !== undefined ? st.rirReel : st.rir; }
  function lectureEcart(e) { return e === null ? null : e >= 2 ? "facile" : e <= -2 ? "difficile" : "conforme"; }
  function seriesValidesV4(h) { return seriesNorm(h && h.series).filter(function (st) { return st.valide && !st.conventionnelle; }); }
  // Lecture d'une seance (entree d'historique) : chaque serie, puis l'exercice. prec / avantPrec : seances comparables precedentes
  // (meme plage) pour la capacite. Chaque serie n'est comparee qu'a la serie de meme position faite a la meme charge.
  function lectureSeanceV4(h, fourchette, prec, avantPrec) {
    var f = enFourchette(fourchette), v = seriesValidesV4(h), n = v.length, vp = prec ? seriesValidesV4(prec) : [], vpp = avantPrec ? seriesValidesV4(avantPrec) : [];
    var cap = function (st) { var R = rirUtilisableV4(st); return R === null ? null : st.reps + R; };
    var series = v.map(function (st, i) {
      var k = i + 1, R = rirUtilisableV4(st), A = rirViseV4(k, n, st.reps, f), E = R === null ? null : round1(R - A), c = cap(st);
      var p = vp[i] && vp[i].charge === st.charge ? vp[i] : null, cp = p ? cap(p) : null, d = c !== null && cp !== null ? c - cp : null;
      var pp = p && vpp[i] && vpp[i].charge === p.charge ? vpp[i] : null, cpp = pp ? cap(pp) : null, dPrec = cp !== null && cpp !== null ? cp - cpp : null;
      var lc = d === null ? null : d >= V4.CAPACITE_SEUIL || (d === 1 && dPrec === 1) ? "hausse" : d <= -V4.CAPACITE_SEUIL || (d === -1 && dPrec === -1) ? "baisse" : "stable";
      return { serie: k, charge: st.charge, reps: st.reps, rir: R, rirVise: A, ecart: E, effort: lectureEcart(E), capacite: c, variationCapacite: d, lectureCapacite: lc };
    });
    var min = plafondEntier(2 * n / 3), saisis = series.filter(function (s) { return s.rir !== null; }).length, mesurable = n > 0 && saisis >= min;
    var dif = series.filter(function (s) { return s.effort === "difficile"; }).length, fac = series.filter(function (s) { return s.effort === "facile"; }).length;
    var effort = !mesurable ? "non_mesure" : (dif >= 2 || (series[0] && series[0].effort === "difficile")) ? "difficile" : (fac >= n / 2 && dif === 0) ? "facile" : "conforme";
    var lues = series.filter(function (s) { return s.lectureCapacite; }), nh = lues.filter(function (s) { return s.lectureCapacite === "hausse"; }).length, nb = lues.filter(function (s) { return s.lectureCapacite === "baisse"; }).length;
    var tendance = lues.length < min || !n ? "non_mesuree" : nh >= n / 2 && nb === 0 ? "hausse" : nb >= n / 2 && nh === 0 ? "baisse" : nh > 0 && nb > 0 ? "incertaine" : "stable";
    var m = mesuresSeance(v), mp = vp.length ? mesuresSeance(vp) : null;
    var repsGagnees = !!mp && m.chargeMax === mp.chargeMax && m.repsAChargeMax > mp.repsAChargeMax;
    return { date: h.date, charge: m.chargeMax, series: series, n: n, rirSaisis: saisis, rirMinimum: min, mesurable: mesurable, effort: effort,
      rir0PremiereSerie: !!(series[0] && series[0].rir === 0), tendance: tendance, repsGagnees: repsGagnees,
      progressionApparente: repsGagnees && tendance === "baisse", hautAtteint: f.type === "reps" && n > 0 && v.filter(function (st) { return st.charge === m.chargeMax; }).every(function (st) { return st.reps >= f.max; }) };
  }
  // Charges deja utilisees sur un exercice (toutes plages ; series valides, non suspectes, en kg), triees.
  function chargesConnues(histTout) {
    var vu = {}; (histTout || []).forEach(function (h) { seriesValidesV4(h).forEach(function (st) { vu[st.charge] = true; }); });
    return Object.keys(vu).map(Number).sort(function (a, b) { return a - b; });
  }
  // Estimation (relation publique d'Epley) des repetitions possibles a la charge y, au meme effort, depuis la derniere serie.
  function estimationRepsV4(derniere, x, y) {
    if (!derniere || !(x > 0) || !(y > 0)) return null; var R = derniere.rir === null ? 0 : derniere.rir, c = derniere.reps + R;
    return Math.max(0, Math.round((30 * (1 + c / 30) * x / y - 30 - R) * 2) / 2);
  }
  // Performance REELLE deja faite a la charge y (meme plage), qui compte seulement si, juste avant, a la charge x, tu faisais au
  // moins autant de repetitions qu'aujourd'hui (repsAujourdhui = moyenne a la charge x). Renvoie la plus recente, ou null.
  function performanceReelleA(histPlage, x, y, repsAujourdhui) {
    var h = trierHist(histPlage).filter(aSeriesValides), out = null;
    for (var i = 1; i < h.length; i++) {
      var mi = mesuresSeance(seriesValidesV4(h[i])), mp = mesuresSeance(seriesValidesV4(h[i - 1]));
      if (mi.chargeMax !== y || mp.chargeMax !== x) continue;
      var avant = mp.seriesAChargeMax ? mp.repsAChargeMax / mp.seriesAChargeMax : 0;
      if (avant + 1e-9 >= repsAujourdhui) out = { date: h[i].date, repsMoy: round1(mi.seriesAChargeMax ? mi.repsAChargeMax / mi.seriesAChargeMax : 0), repsAvant: round1(avant) };
    }
    return out;
  }
  // Analyse V4 d'un exercice du programme. hist : historique (toutes plages) ; f : plage de la routine ; exRoutine : l'exercice de
  // la routine (fourchetteOrigine si une prolongation est en cours). Renvoie { diagnostic, decision } ; decision = null (garder /
  // conseil seul) ou { type: "retour" | "hausse" | "prolonger" | "baisse_possible", ... } avec les chiffres. Aucune ecriture.
  function analyseExerciceV4(hist, f, exRoutine, aujourdhui) {
    f = enFourchette(f);
    var hp = historiqueMemePlage(hist, f).filter(aSeriesValides), nom = exRoutine && exRoutine.name;
    var diag = { fourchette: texteFourchette(f), signaux: [], conseil: null, lecture: null, phase: null };
    if (f.type !== "reps") { diag.conseil = "Fourchette non lue par le coach V4."; return { diagnostic: diag, decision: null }; }
    if (!hp.length) { diag.signaux.push("aucune_seance"); diag.conseil = "Pas encore de séance dans cette fourchette."; return { diagnostic: diag, decision: null }; }
    var n = hp.length, der = hp[n - 1], age = der.date ? joursEntre(der.date, aujourdhui) : null;
    if (age === null || age > REGLES.ADAPT_RECENT_JOURS) { diag.signaux.push("reference_trop_ancienne"); diag.conseil = "Dernière séance de plus de " + REGLES.ADAPT_RECENT_JOURS + " jours : pas assez de données récentes."; return { diagnostic: diag, decision: null }; }
    var L = lectureSeanceV4(der, f, hp[n - 2], hp[n - 3]); diag.lecture = L; diag.date = der.date;
    if (!L.n) { diag.conseil = "Charge au poids du corps : lue en répétitions seulement."; return { diagnostic: diag, decision: null }; }
    var ch = L.charge, charges = chargesConnues(hist), fT = texteFourchette(f), origine = exRoutine && exRoutine.fourchetteOrigine ? String(exRoutine.fourchetteOrigine) : null;
    // Phase : reprise = les 2 premieres seances a une charge plus lourde que la precedente (meme plage).
    var cm = hp.map(function (h) { return mesuresSeance(seriesValidesV4(h)).chargeMax; }), s = n - 1; while (s > 0 && cm[s - 1] === ch) s--;
    var aLaCharge = n - s, avantCh = s > 0 ? cm[s - 1] : null;
    diag.phase = avantCh !== null && avantCh < ch && aLaCharge <= 2 ? "reprise" : L.hautAtteint ? "haut_atteint" : "montee";
    if (!L.mesurable) diag.signaux.push("rir_manquant");
    if (L.rir0PremiereSerie) diag.signaux.push("rir0_premiere_serie");
    if (L.progressionApparente) diag.signaux.push("progression_apparente");
    var manque = L.mesurable ? null : "Effort non mesuré : RIR saisi sur " + L.rirSaisis + " série" + (L.rirSaisis > 1 ? "s" : "") + " sur " + L.n + " (il en faut " + L.rirMinimum + ").";
    // R. Retour : les 2 seances de reprise ratees (au moins la moitie des series sous le bas, sans marge).
    var echec = function (h) { var l = lectureSeanceV4(h, f); var sous = l.series.filter(function (x) { return x.reps < f.min && (x.ecart === null || x.ecart <= 0); }); return l.n > 0 && sous.length >= l.n / 2; };
    if (avantCh !== null && avantCh < ch && aLaCharge === 2 && echec(hp[n - 2]) && echec(der)) {
      var inter = charges.filter(function (c) { return c > avantCh && c < ch; });
      var dec = { type: "retour", depuis: ch, vers: avantCh, fourchette: fT };
      if (inter.length) { dec.vers = inter[0]; dec.intermediaire = true; }
      else if (f.max < V4.FOURCHETTE_MAX && !origine) { dec.type = "prolonger"; dec.charge = avantCh; dec.nouvelleFourchette = f.min + "-" + V4.FOURCHETTE_MAX; dec.chargeSuivante = ch; dec.apresEchec = true; }
      else dec.chargeManquante = true;
      diag.conseil = "La hausse à " + chiffre(ch) + " kg n'est pas passée sur 2 séances."; return { diagnostic: diag, decision: dec };
    }
    // H. Haut de la fourchette atteint.
    if (L.hautAtteint) {
      var derniere = L.series[L.n - 1];
      if (L.mesurable) {
        var dures = L.series.filter(function (x) { return x.effort === "difficile"; }).length;
        if (dures || L.rir0PremiereSerie || (derniere.ecart !== null && derniere.ecart < -V4.TOLERANCE)) {
          diag.conseil = "Haut de la fourchette atteint, mais trop dur : garde " + chiffre(ch) + " kg et vise le RIR prévu sur chaque série."; return { diagnostic: diag, decision: null };
        }
      } else {
        var prec = n >= 2 ? lectureSeanceV4(hp[n - 2], f) : null;
        if (!prec || prec.charge !== ch || !prec.hautAtteint) { diag.conseil = "Haut de la fourchette atteint. " + manque + " Une 2e séance au haut est nécessaire avant une hausse."; return { diagnostic: diag, decision: null }; }
      }
      var dessus = charges.filter(function (c) { return c > ch && c <= ch * (1 + V4.HAUSSE_MAX_PCT) + 1e-9; });
      if (!dessus.length) { diag.signaux.push("charge_suivante_inconnue"); diag.conseil = "Haut de la fourchette atteint : passe à la plus petite charge disponible au-dessus de " + chiffre(ch) + " kg. Le coach l'enregistrera à ta prochaine séance."; return { diagnostic: diag, decision: null }; }
      var y = dessus[0], repsAuj = (function () { var a = L.series.filter(function (x) { return x.charge === ch; }); return a.reduce(function (t, x) { return t + x.reps; }, 0) / a.length; })();
      var reel = performanceReelleA(hp, ch, y, repsAuj), est = reel ? null : estimationRepsV4(derniere, ch, y);
      var decH = { type: "hausse", depuis: ch, vers: y, fourchette: fT, reel: reel, estimation: est, sansRir: !L.mesurable, retablirFourchette: origine };
      if (reel && reel.repsMoy < f.min && f.max < V4.FOURCHETTE_MAX && !origine) { decH = { type: "prolonger", charge: ch, nouvelleFourchette: f.min + "-" + V4.FOURCHETTE_MAX, chargeSuivante: y, fourchette: fT, reel: reel }; }
      diag.conseil = "Haut de la fourchette atteint, effort " + (L.mesurable ? "conforme" : "non mesuré") + "."; return { diagnostic: diag, decision: decH };
    }
    // Garder : progression normale (conseil de repetitions inchange).
    diag.conseil = (manque ? manque + " " : "") + (L.progressionApparente ? "Tu as gagné des répétitions en forçant davantage, pas en étant plus fort. Rien à changer pour l'instant."
      : L.tendance === "hausse" ? "Force en hausse sur la plupart des séries." : L.tendance === "baisse" ? "Capacité en baisse sur la plupart des séries : à surveiller."
      : L.tendance === "incertaine" ? "Évolution incertaine : des séries montent, d'autres baissent." : "Garde " + chiffre(ch) + " kg : progression normale.");
    diag.parDefaut = !L.progressionApparente && ["hausse", "baisse", "incertaine"].indexOf(L.tendance) < 0; // phrase accordee ensuite avec l'etat reel de l'exercice
    return { diagnostic: diag, decision: null, baissePossible: { charge: ch, charges: charges, tendance: L.tendance, mesurable: L.mesurable } };
  }
  // Lecture sur 5 semaines : TOUTES les seances depuis au moins 35 jours a la meme charge et dans la meme fourchette, qu'il y en ait 1, 2 ou 3
  // par semaine (6 seances au moins). Une pause remet a zero : 14 jours sans l'exercice, ou 10 jours sans
  // aucune seance (reprises : dates de reprise apres un tel arret) ; il faut du temps pour retrouver son niveau. Seules comptent les series
  // faites a la charge du jour, en meme nombre partout (une serie ajoutee ou retiree du programme n'est ni un progres ni une baisse).
  // Retour : null (pas assez de recul) ou { seances, depuis, charge, reps, capacite } ; reps et capacite (repetitions + RIR, si saisi partout)
  // = { avant, apres, debut, fin } par serie : 1re moitie, 2e moitie, ses 2 premieres seances, ses 2 dernieres ; plateau = debut reel si les resultats etaient deja les memes avant.
  function lectureLongueV4(hist, fourchette, reprises, seancesMin) {
    var f = enFourchette(fourchette); if (f.type !== "reps") return null;
    var h = historiqueMemePlage(hist, f).filter(function (x) { return x.date && seriesValidesV4(x).length; }), n = h.length; if (n < V4.BLOCAGE_SEANCES) return null;
    var ch = function (x) { return mesuresSeance(seriesValidesV4(x)).chargeMax; }, c = ch(h[n - 1]), i = n - 1;
    var suivie = function (q) { return ch(h[q - 1]) === c && joursEntre(h[q - 1].date, h[q].date) <= V4.BLOCAGE_PAUSE_JOURS && !(reprises || []).some(function (d) { return d > h[q - 1].date && d <= h[q].date; }); };
    while (i > 0 && suivie(i)
      && (n - i < (seancesMin || V4.BLOCAGE_SEANCES) || joursEntre(h[i].date, h[n - 1].date) < V4.BLOCAGE_JOURS)) i--;
    var b = h.slice(i).map(function (x) { return { date: x.date, series: seriesValidesV4(x).filter(function (st) { return st.charge === c; }) }; });
    var max = b.reduce(function (a, x) { return Math.max(a, x.series.length); }, 0);
    b = b.filter(function (x) { return x.series.length * 2 >= max; }); // seance ecourtee : non comparable
    if (b.length < V4.BLOCAGE_SEANCES || joursEntre(b[0].date, b[b.length - 1].date) < V4.BLOCAGE_JOURS) return null;
    var k = b.reduce(function (a, x) { return Math.min(a, x.series.length); }, max), m = Math.floor(b.length / 2);
    var rirPartout = b.every(function (x) { return x.series.slice(0, k).every(function (st) { return rirUtilisableV4(st) !== null; }); });
    var moy = function (l, rir) { return l.reduce(function (a, x) { return a + x.series.slice(0, k).reduce(function (t, st) { return t + st.reps + (rir ? rirUtilisableV4(st) : 0); }, 0) / k; }, 0) / l.length; };
    var med = function (l, rir) { var v = l.map(function (x) { return moy([x], rir); }).sort(function (p, q) { return p - q; }), q = v.length >> 1; return v.length % 2 ? v[q] : (v[q - 1] + v[q]) / 2; };
    var ecart = (function () { var t = moy(b, false); return b.reduce(function (a, x) { return Math.max(a, Math.abs(moy([x], false) - t)); }, 0); })();
    var trois = function (rir) { return { gainMedian: med(b.slice(-m), rir) - med(b.slice(0, m), rir), avant: moy(b.slice(0, m), rir), apres: moy(b.slice(-m), rir), debut: moy(b.slice(-m).slice(0, 2), rir), fin: moy(b.slice(-2), rir) }; };
    // Debut reel du plateau : seances plus anciennes, meme charge, au meme niveau a 1 repetition par serie pres (sert a dater, pas a juger).
    var mb = moy(b, false), d0 = i, plus = 0; while (d0 > 0 && suivie(d0)) {
      var sv = seriesValidesV4(h[d0 - 1]).filter(function (st) { return st.charge === c; }); if (sv.length < k || Math.abs(moy([{ series: sv }], false) - mb) > 1) break; d0--; plus++; }
    return { seances: b.length, depuis: b[0].date, plateau: { depuis: plus ? h[d0].date : b[0].date, seances: b.length + plus }, charge: c, bas: f.min, ecart: ecart, reps: trois(false), capacite: rirPartout ? trois(true) : null };
  }
  // Exercice bloque : ni progres ni baisse sur la lecture longue, en moyenne ET en mediane (une seule mauvaise serie ne cache pas un progres). Mesure : repetitions + RIR s'il est saisi partout (gagner une repetition en
  // forcant plus n'est pas progresser), sinon repetitions. Series tres longues (20 et plus) : RIR difficile a estimer, les DEUX doivent etre plates.
  function blocageV4(hist, fourchette, reprises) {
    var L = lectureLongueV4(hist, fourchette, reprises); if (!L) return null;
    // Exercice fait une fois par semaine : si 5 semaines ne suffisent pas a conclure, 8 seances permettent de lire le RIR, sans aucun gain tolere.
    return plateauV4(L, V4.BLOCAGE_GAIN) || (L.seances < V4.BLOCAGE_SEANCES_RIR ? plateauV4(lectureLongueV4(hist, fourchette, reprises, V4.BLOCAGE_SEANCES_RIR), 0, true) : null);
  }
  function plateauV4(L, gainMax, complet) {
    if (!L || (complet && L.seances < V4.BLOCAGE_SEANCES_RIR)) return null;
    var plat = function (x) { var g = x.apres - x.avant; return g <= gainMax + 1e-9 && x.gainMedian <= V4.BLOCAGE_GAIN + 1e-9 && g >= -Math.max(V4.BLOCAGE_BAISSE, x.avant * V4.BLOCAGE_BAISSE_PCT) - 1e-9; };
    if (L.ecart > Math.max(V4.BLOCAGE_ECART, L.reps.avant * V4.BLOCAGE_ECART_PCT) + 1e-9) return null; // un creux puis une reprise n'est pas un plateau
    // Peu de seances (exercice fait une fois par semaine) : le RIR seul est trop imprecis, les repetitions doivent aussi etre plates.
    var deux = L.bas >= V4.BLOCAGE_RIR_REPS_MAX || L.seances < V4.BLOCAGE_SEANCES_RIR, x = L.capacite && !deux ? L.capacite : L.reps;
    if (!plat(x) || (deux && L.capacite && !plat(L.capacite))) return null;
    return { seances: L.plateau.seances, depuis: L.plateau.depuis, lecture: L.depuis, charge: L.charge, gain: Math.round((x.apres - x.avant) * 100) / 100, rir: x === L.capacite };
  }
  // Baisse lente : meme lecture, dans l'autre sens. La 2e moitie ET les 2 dernieres seances sont nettement sous la 1re (au moins 1 repetition
  // par serie et 3 %), en repetitions comme en repetitions + RIR : s'arreter plus tot n'est pas baisser.
  // Et la 2e moitie ne remonte pas : une chute d'un coup (autre reglage, mauvaise passe) suivie d'une reprise n'est pas une baisse lente.
  function baisseLenteV4(hist, fourchette, reprises) {
    var L = lectureLongueV4(hist, fourchette, reprises); if (!L) return null;
    var baisse = function (x) { var seuil = Math.max(V4.BAISSE_LENTE_REPS, x.avant * V4.BAISSE_LENTE_PCT) - 1e-9; return x.avant - x.apres >= seuil && x.avant - x.fin >= seuil && x.fin <= x.debut + V4.BAISSE_LENTE_REMONTEE; };
    if (!baisse(L.reps) || (L.capacite && !baisse(L.capacite))) return null;
    return { seances: L.seances, depuis: L.depuis, charge: L.charge, avant: round1(L.reps.avant), apres: round1(L.reps.fin), pct: round1((L.reps.avant - L.reps.fin) / L.reps.avant * 100) };
  }
  // Baisse V4 (quand la regle de « baisse confirmee » existante se declenche) : -5 % vers la charge connue la plus proche en
  // dessous, jamais plus de -10 % ; force stable avec RIR en hausse -> pas de baisse.
  function baisseV4(ch, charges, tendance, mesurable) {
    if (mesurable && (tendance === "stable" || tendance === "hausse")) return { type: "pas_de_baisse", texte: "Ta force n'a pas baissé : tu t'arrêtes plus tôt qu'avant. Vise le RIR prévu sur chaque série." };
    var bas = ch * (1 - V4.BAISSE_MAX_PCT), cible = ch * (1 - V4.BAISSE_CIBLE_PCT);
    var ok = (charges || []).filter(function (c) { return c < ch && c >= bas - 1e-9; }).sort(function (a, b) { return Math.abs(a - cible) - Math.abs(b - cible); });
    if (!ok.length) return { type: "charge_manquante", texte: "Aucune charge connue entre " + chiffre(round1(bas)) + " et " + chiffre(ch) + " kg : garde " + chiffre(ch) + " kg et vise le bas de la fourchette avec le RIR prévu. Si ta salle a une charge dans cet écart, utilise-la : le coach l'enregistrera." };
    return { type: "baisse", depuis: ch, vers: ok[0], pct: round1((ch - ok[0]) / ch * 100) };
  }
  // Suivi d'une decision V4 acceptee (charge) : bilan apres 2 seances faites depuis l'acceptation.
  function bilanDecisionV4(d, hist, fourchette) {
    if (!d || d.statut !== "acceptee" || !d.v4 || !d.apres || !(d.apres.charge > 0)) return null;
    var f = enFourchette(fourchette), apres = trierHist(hist).filter(function (h) { return h.date && d.le && h.date >= String(d.le).slice(0, 10) && aSeriesValides(h); });
    if (apres.length < 2) return { statut: "en_cours", seances: apres.length };
    var ok = apres.slice(0, 2).every(function (h) { var v = seriesValidesV4(h).filter(function (st) { return st.charge === d.apres.charge; }); return v.length && v.filter(function (st) { return st.reps >= f.min; }).length >= v.length / 2; });
    return { statut: ok ? "reussie" : "a_revoir", seances: apres.length };
  }
  function annulerDecision(brut, id, le) {
    var o = lireDecisions(brut), out = decisionsVides();
    Object.keys(o.decisions).forEach(function (k) { out.decisions[k] = o.decisions[k]; });
    var d = out.decisions[id]; if (!d || d.statut !== "acceptee") return { ok: false, decisions: out };
    var c = {}; Object.keys(d).forEach(function (k) { c[k] = d[k]; }); c.statut = "refusee"; c.annulee = true; c.annuleeLe = le || null; out.decisions[id] = c;
    return { ok: true, decisions: out };
  }

  // ═══════════════════════ 5 ter. DUREE ESTIMEE DES SEANCES (0.20.0) ═══════════════════════
  // Estimation a partir du PROGRAMME (series, repetitions visees, repos prevus, echauffement, transitions). Aucune duree cible :
  // la reference est toujours la duree estimee du programme ACTUEL, calculee de la meme facon (les hypotheses se compensent).
  var DUREE = Object.freeze({ SECONDES_PAR_REP: 3, ECHAUFFEMENT_SERIE_S: 30, ECHAUFFEMENT_REPOS_S: 60, TRANSITION_S: 60, REPOS_DEFAUT_S: 90, REPS_INCONNUES: 10 });
  function dureeSerieTravail(f) {
    if (f.type === "duree") return f.min !== null && f.max !== null ? (f.min + f.max) / 2 : f.min || f.max || DUREE.REPS_INCONNUES * DUREE.SECONDES_PAR_REP;
    if (f.type === "serie100") return 100 * DUREE.SECONDES_PAR_REP;
    if (f.type === "reps" && f.min !== null && f.max !== null) return (f.min + f.max) / 2 * DUREE.SECONDES_PAR_REP;
    return DUREE.REPS_INCONNUES * DUREE.SECONDES_PAR_REP;
  }
  // 0.20.1 : pas de repos apres la derniere serie (la transition suit) ; exercice unilateral = deux cotes, temps d'execution double.
  function estUnilateral(nom) { return /unilat|une main|un bras|une jambe/i.test(String(nom || "")); }
  function dureeExercice(e) {
    var f = lireFourchette(e && e.repsTarget), n = int(e && e.sets) || REGLES.SERIES_PREVUES_DEFAUT, repos = num(e && e.rest), ech = int(e && e.warmupSets) || 0;
    if (!(repos >= 0)) repos = DUREE.REPOS_DEFAUT_S;
    var execution = dureeSerieTravail(f) * (estUnilateral(e && e.name) ? 2 : 1);
    return Math.round(n * execution + Math.max(0, n - 1) * repos + ech * (DUREE.ECHAUFFEMENT_SERIE_S + DUREE.ECHAUFFEMENT_REPOS_S));
  }
  function dureeRoutine(r) {
    var exs = (r && Array.isArray(r.exercises) ? r.exercises : []).filter(Boolean);
    var parEx = exs.map(function (e) { return { nom: e.name, secondes: dureeExercice(e) }; });
    var tot = parEx.reduce(function (a, x) { return a + x.secondes; }, 0) + Math.max(0, exs.length - 1) * DUREE.TRANSITION_S;
    return { routineId: r ? r.id : null, nom: r ? r.name || "" : "", secondes: tot, minutes: Math.round(tot / 60), exercices: parEx };
  }
  function dureeProgramme(routines) {
    var ss = (Array.isArray(routines) ? routines : []).filter(Boolean).map(dureeRoutine);
    return { seances: ss, totalSecondes: ss.reduce(function (a, x) { return a + x.secondes; }, 0), hypotheses: DUREE };
  }
  // Compare deux programmes : ok si aucune seance ne depasse sa duree actuelle de plus de toleranceS, et si le total n'augmente pas.
  function comparerDurees(avant, apres, toleranceS) {
    var tol = num(toleranceS) || 0, a = dureeProgramme(avant), b = dureeProgramme(apres), parId = {};
    a.seances.forEach(function (x) { parId[String(x.routineId)] = x.secondes; });
    var seances = b.seances.map(function (x) { var av = parId[String(x.routineId)]; return { routineId: x.routineId, nom: x.nom, avant: av === undefined ? null : av, apres: x.secondes, ecart: av === undefined ? null : x.secondes - av }; });
    var ok = seances.every(function (x) { return x.avant !== null && x.ecart <= tol; }) && b.totalSecondes <= a.totalSecondes;
    return { ok: ok, toleranceS: tol, seances: seances, totalAvant: a.totalSecondes, totalApres: b.totalSecondes, ecartTotal: b.totalSecondes - a.totalSecondes };
  }

  // ═══════════════════════ 6. ANALYSE COMPLETE ═══════════════════════
  // donnees : { sessions, routines?, fatigue? (reponses du questionnaire), profil? }
  // options : { maintenant (Date ou texte, defaut : maintenant), normaliserNom, classements, musclesSuivis }
  // Retour : un objet NEUF ; les donnees recues ne sont jamais modifiees.
  //
  // Format reserve aux futures propositions (aucune n'est produite en op. 3) :
  //   { id, domaine: "progression"|"fatigue"|"recuperation"|"volume"|"priorites"|"morphologie", cible: { exercice?, muscle?, routineId? },
  //     avant: {...}, apres: {...}, raison: "...", donneesUtilisees: {...}, statut: "proposee" }
  // Seule l'application, apres validation explicite de l'utilisateur, pourra en tenir compte.
  // Instant de reference de la recuperation dans analyser() : l'instant exact si options.maintenant est une date-heure (Date, nombre) ;
  // pour un jour seul (« AAAA-MM-JJ ») ou sans options.maintenant fixe, la fin de ce jour local (23:59:59.999), pour un resultat reproductible.
  function instantAnalyse(maintenant, aujourdhui) {
    if (maintenant instanceof Date && isFinite(maintenant.getTime())) return maintenant.getTime();
    if (typeof maintenant === "number" && isFinite(maintenant)) return maintenant;
    if (typeof maintenant === "string" && !/^\d{4}-\d{2}-\d{2}$/.test(maintenant) && isFinite(Date.parse(maintenant))) return Date.parse(maintenant);
    var p = aujourdhui.split("-").map(Number); return new Date(p[0], p[1] - 1, p[2], 23, 59, 59, 999).getTime();
  }
  function analyser(donnees, options) {
    donnees = donnees || {}; options = options || {};
    var aujourdhui = options.maintenant !== undefined ? dateLocale(options.maintenant) : jourParDefaut();
    var brutes = Array.isArray(donnees.sessions) ? donnees.sessions : [];
    var seances = normaliserSeances(brutes, options);
    // Qualite des donnees (aucune correction, seulement un constat).
    var horsOrdre = 0; for (var i = 1; i < brutes.length; i++) { var a = dateSeance(brutes[i - 1]), b = dateSeance(brutes[i]); if (a && b && b < a) horsOrdre++; }
    var ids = {}, doublonsId = 0; brutes.forEach(function (s) { if (s && s.id !== undefined && s.id !== null) { if (ids[s.id]) doublonsId++; ids[s.id] = 1; } });
    var rir = { saisi: 0, prerempli: 0, non_verifie: 0, inconnu: 0 }, nbSeries = 0, nbValides = 0, fourchettesIllisibles = {};
    seances.forEach(function (s) { s.exercices.forEach(function (e) {
      if (e.fourchette.type === "inconnu") fourchettesIllisibles[e.fourchette.texte] = true;
      e.series.forEach(function (st) { nbSeries++; if (st.valide) { nbValides++; rir[st.statutRir]++; } }); }); });
    // Par exercice.
    var noms = []; seances.forEach(function (s) { s.exercices.forEach(function (e) { if (noms.indexOf(e.nom) === -1) noms.push(e.nom); }); });
    var seriesPrevues = {};
    (Array.isArray(donnees.routines) ? donnees.routines : []).forEach(function (r) { ((r && r.exercises) || []).forEach(function (e) {
      if (estActivation(e)) return; // serie(s) d'activation : pas des series prevues de travail
      var n = (typeof options.normaliserNom === "function" ? options.normaliserNom : nomParDefaut)(e && e.name); var k = int(e && e.sets); if (n && k && !(n in seriesPrevues)) seriesPrevues[n] = k; }); });
    var exercices = {};
    noms.forEach(function (n) {
      var h = historiqueExercice(seances, n), dern = h[h.length - 1];
      exercices[n] = {
        catalogue: classerExercice(n, options), seances: h.length, derniereDate: dern.date, fourchette: dern.fourchette, mode: modeMesure(dern.fourchette),
        derniereMesure: mesuresSeance(dern.series), diagnostic: diagnostiquer(historiqueMemePlage(h, dern.fourchette), dern.fourchette), tendance: tendance(h, dern.fourchette),
        conseil: conseilProgression(h, { seriesPrevues: seriesPrevues[n], fourchette: dern.fourchette, aujourdhui: aujourdhui })
      };
    });
    // 0.14.0 : UNE seule source par sujet. Volume et frequence = volumeMuscles (28 jours, direct / indirect separes, valeurs reelles) ;
    // recuperation = dernieresSollicitations (principal et secondaire, heure reelle si fiable). Les anciennes volume(), recuperation()
    // et priorites() restent exportees, intactes, mais ne sont plus appelees ici. Les priorites seront un constat du diagnostic (etape 6).
    var optsVolume = {}; Object.keys(options).forEach(function (k) { optsVolume[k] = options[k]; }); optsVolume.fin = aujourdhui; delete optsVolume.jours;
    return {
      version: VERSION, aujourdhui: aujourdhui,
      donnees: { seances: seances.length, series: nbSeries, seriesValides: nbValides, rir: rir, seancesHorsOrdre: horsOrdre, idsEnDouble: doublonsId,
        seancesSansDate: seances.filter(function (s) { return !s.date; }).length, fourchettesIllisibles: Object.keys(fourchettesIllisibles),
        exercicesNonClasses: noms.filter(function (n) { return exercices[n].catalogue.source === "non_classe"; }) },
      exercices: exercices,
      fatigue: { questionnaire: scoreFatigue(donnees.fatigue), rir7j: rirRecent(seances, aujourdhui, 7) },
      recuperation: dernieresSollicitations(seances, instantAnalyse(options.maintenant, aujourdhui), options),
      volume: volumeMuscles(seances, optsVolume),
      morphologie: morphologie(donnees.profil),
      propositions: []
    };
  }

  return Object.freeze({
    VERSION: VERSION, REGLES: REGLES, GROUPES: GROUPES, GROUPES_SUIVIS_V1: GROUPES_SUIVIS_V1,
    CATALOGUE: Object.freeze(CATALOGUE.slice()), CHAMPS_MORPHO: CHAMPS_MORPHO,
    // 1. normalisation
    CHARGES_CONVENTIONNELLES: CHARGES_CONVENTIONNELLES, chargeConventionnelle: chargeConventionnelle, uniteEntree: uniteEntree,
    lireRir: lireRir, statutRir: statutRir, lireFourchette: lireFourchette, dateSeance: dateSeance, dateLocale: dateLocale, joursEntre: joursEntre,
    trierSeances: trierSeances, normaliserSerie: normaliserSerie, estActivation: estActivation, normaliserSeances: normaliserSeances, historiqueExercice: historiqueExercice,
    // 2. mesures
    e1RM: e1RM, forceSerie: forceSerie, mesuresSeance: mesuresSeance,
    // 3. catalogue
    classerExercice: classerExercice,
    // 3 bis. choix de l'utilisateur (0.16.0)
    LIBELLES_GROUPES: LIBELLES_GROUPES, libelleGroupe: libelleGroupe, classementsVides: classementsVides, lireClassements: lireClassements, validerClassement: validerClassement,
    choisirClassement: choisirClassement, choixUtilisateur: choixUtilisateur, classementsMoteur: classementsMoteur, classementsARevoir: classementsARevoir, fusionnerClassements: fusionnerClassements,
    // 3 ter. synchronisation cloud des choix (0.17.0, fonctions pures)
    SYNCHRO: SYNCHRO, ligneCloud: ligneCloud, choixDepuisLigne: choixDepuisLigne, memeContenu: memeContenu, aEnvoyer: aEnvoyer, fusionnerCloud: fusionnerCloud, confirmerEnvoi: confirmerEnvoi,
    journalVide: journalVide, lireJournal: lireJournal, ajouterAuJournal: ajouterAuJournal, journalContient: journalContient, aArchiver: aArchiver, confirmerArchivage: confirmerArchivage, purgerJournal: purgerJournal, synchroniserClassements: synchroniserClassements,
    // 0.12.0 comparaison dans la meme plage
    memePlage: memePlage, historiqueMemePlage: historiqueMemePlage, referenceConseil: referenceConseil,
    // 4. diagnostics
    modeMesure: modeMesure, axesProgression: axesProgression, comparer: comparer, natureProgression: natureProgression, diagnostiquer: diagnostiquer, tendance: tendance, conseilProgression: conseilProgression,
    bilanExercice: bilanExercice, recordsExercice: recordsExercice,
    volumeEntre: volumeEntre, meilleureSerieEntre: meilleureSerieEntre, tendanceGenerale: tendanceGenerale, TENDANCES: TENDANCES,
    syntheseExercice: syntheseExercice, pistesAdaptation: pistesAdaptation, comparabilite: comparabilite, blocComparable: blocComparable, analyseExercice: analyseExercice, filtrerSuspectes: filtrerSuspectes,
    // 5. domaines
    // 5 bis. propositions d'adaptation (0.18.0)
    fatiguePourAdaptation: fatiguePourAdaptation, propositionsAdaptation: propositionsAdaptation, appliquerProposition: appliquerProposition, chargeCibleActive: chargeCibleActive,
    DUREE: DUREE, dureeExercice: dureeExercice, dureeRoutine: dureeRoutine, dureeProgramme: dureeProgramme, comparerDurees: comparerDurees,
    // lot 3 : briques lues par l'arbitre (coach-arbitre.js), inchangees
    exercicesDuProgramme: exercicesDuProgramme, seancesApres: seancesApres, plageDecision: plageDecision, productivite: productivite, nouvelleFourchette: nouvelleFourchette, texteFourchette: texteFourchette, chiffre: chiffre,
    decisionsVides: decisionsVides, lireDecisions: lireDecisions, enregistrerDecision: enregistrerDecision,
    V4: V4, rirViseV4: rirViseV4, lectureSeanceV4: lectureSeanceV4, analyseExerciceV4: analyseExerciceV4, baisseV4: baisseV4, chargesConnues: chargesConnues,
    estimationRepsV4: estimationRepsV4, performanceReelleA: performanceReelleA, bilanDecisionV4: bilanDecisionV4, blocageV4: blocageV4, baisseLenteV4: baisseLenteV4, lectureLongueV4: lectureLongueV4, annulerDecision: annulerDecision,
    FATIGUE_CRITERES: FATIGUE_CRITERES, NIVEAUX_FATIGUE: NIVEAUX_FATIGUE, scoreFatigue: scoreFatigue, repondreFatigue: repondreFatigue, heureSeance: heureSeance, dernieresSollicitations: dernieresSollicitations, rirRecent: rirRecent, recuperation: recuperation, volume: volume, priorites: priorites, morphologie: morphologie,
    // 5 bis. volume et performances par muscle (etape 3, constats seulement)
    volumeMuscles: volumeMuscles, performanceMuscles: performanceMuscles, bilanEntrainement: bilanEntrainement,
    // 6. analyse complete
    analyser: analyser
  });
});
