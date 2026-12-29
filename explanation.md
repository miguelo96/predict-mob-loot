how it works

since java 1.20 drops arent really random so if you didnt know that you were being tricked. each mob has its own list of numbers made from the world seed. every death eats some of the list, so if you know where you are you know whats next

calls eaten per death
enderman and blaze: 1, with looting (any lvl) 2
wither skeleton: 3, with looting (any lvl) 5
not killed by you: enderman same as above, blaze 0, wither skeleton 2 (no looting)

so switching weapons changes which numbers you get so you can trick the house

find position: put the drops you saw, it looks for where they fit. more kills = less guesses
or load random_sequences.dat from the world and skip the counting

why is it wrong
something died that you didnt count
you used the wrong weapon
/random reset (start from 0)
custom salt, datapack or other weird settings
1.20 pre-releases 1 to 4

the math is in engine.js, python version i mocked up before this in enderman_rng.py and wither_skeleton_rng.py