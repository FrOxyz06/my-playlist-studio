// Made-up people for the discovery test: the songs are real, the listeners are not. One song per artist.
// The first two were used to choose settings, the others were not. The last two are from scenes the lists know
// less about. Where artists are from was tried out on maghreb and only checked on spanish.
const from = (text) => text.trim().split('\n').map((line) => line.trim().split(' | '));
export const PEOPLE = {
  dreamy: from(`
    Slowdive | Alison
    My Bloody Valentine | Sometimes
    Beach House | Space Song
    Cocteau Twins | Heaven or Las Vegas
    Mazzy Star | Fade Into You
    DIIV | Doused
    Alvvays | Archie, Marry Me
    Ride | Vapour Trail
    Deerhunter | Desire Lines
    Cigarettes After Sex | Apocalypse
    Wild Nothing | Shadow
    Real Estate | Darling`),
  metal: from(`
    Metallica | Fade to Black
    Opeth | Ghost of Perdition
    Gojira | Stranded
    Mastodon | Blood and Thunder
    Tool | Schism
    Iron Maiden | The Trooper
    Black Sabbath | Paranoid
    Slayer | Raining Blood
    Megadeth | Symphony of Destruction
    Pantera | Walk
    Judas Priest | Painkiller
    Lamb of God | Redneck`),
  jazz: from(`
    Miles Davis | So What
    John Coltrane | Naima
    Bill Evans | Peace Piece
    Chet Baker | Almost Blue
    Nina Simone | Feeling Good
    Dave Brubeck | Take Five
    Herbie Hancock | Cantaloupe Island
    Charles Mingus | Goodbye Pork Pie Hat
    Thelonious Monk | 'Round Midnight
    Cannonball Adderley | Autumn Leaves
    Ella Fitzgerald | Summertime
    Sonny Rollins | St. Thomas`),
  rap: from(`
    Kendrick Lamar | Money Trees
    J. Cole | No Role Modelz
    Travis Scott | goosebumps
    Future | Mask Off
    Drake | Passionfruit
    Kanye West | Runaway
    Tyler, The Creator | See You Again
    A$AP Rocky | L$D
    Frank Ocean | Nights
    SZA | Good Days
    Childish Gambino | Redbone
    Mac Miller | The Spins`),
  maghreb: from(`
    Stromae | Papaoutai
    Gims | Sapés comme jamais
    Saad Lamjarred | Lm3allem
    ElGrandeToto | Mghayer
    Aya Nakamura | Djadja
    Soolking | Guérilla
    PNL | Au DD
    Khaled | Aïcha
    Oum | Taragalte
    Hoba Hoba Spirit | Fhamator
    Rachid Taha | Ya rayah
    Cheb Mami | Parisien du Nord
    Indila | Dernière danse
    Damso | Macarena
    Ninho | Goutte d'eau
    Booba | DKR
    Orelsan | Basique
    Angèle | Balance ton quoi
    Souad Massi | Raoui
    Tinariwen | Sastanàqqàm`),
  spanish: from(`
    Rosalía | MALAMENTE
    Bad Bunny | Tití Me Preguntó
    KAROL G | PROVENZA
    Shakira | Antología
    Juanes | La camisa negra
    Soda Stereo | De música ligera
    Café Tacvba | Eres
    Natalia Lafourcade | Hasta la raíz
    Residente | René
    C. Tangana | Demasiadas mujeres
    Mon Laferte | Tu falta de querer
    Calle 13 | Latinoamérica
    Maná | Rayando el sol
    Bomba Estéreo | To My Love
    Gustavo Cerati | Crimen
    Manu Chao | Me gustas tú`),
};
