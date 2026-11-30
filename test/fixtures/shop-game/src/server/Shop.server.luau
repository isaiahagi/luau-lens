-- Sample game with deliberate mistakes, used by the end-to-end tests.
local DataStoreService = game:GetService("DataStoreService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local coinsStore = DataStoreService:GetDataStore("Coins")
local Remotes = ReplicatedStorage.Remotes

Remotes.Collect.OnServerEvent:Connect(function(player, amount)
	player.leaderstats.Coins.Value += amount
end)

game.Players.PlayerRemoving:Connect(function(player)
	coinsStore:SetAsync(player.UserId, player.leaderstats.Coins.Value)
end)
